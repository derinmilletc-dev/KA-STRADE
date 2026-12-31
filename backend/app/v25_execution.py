"""V25 Live Guard: fail-closed Binance USD-M Futures execution plane.

Live trading is compiled as a separate transport from Demo. It starts read
only and requires encrypted OWNER-account credentials, a 24-hour key-bound
consent, completed Demo evidence, an acknowledged risk policy, and a fresh
OWNER arm before entries. Cancellation, protection repair, and tracked-position
closure remain available because they reduce risk.
"""

from __future__ import annotations

import asyncio
import copy
from copy import deepcopy
from contextlib import nullcontext
from .symbol_lock import SymbolAwareLock, entry_guard, position_guard
from . import manual_tickets
from . import ticket_protection
from . import instruments
import hashlib
import hmac
import inspect
import json
import logging
import math
import os
import re
import time
import traceback
import uuid
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from types import MappingProxyType
from typing import Any, Callable, Literal
from urllib.parse import urlencode

import httpx
import websockets
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, model_validator

from .analysis import analyze
from .strategies.contracts import StrategyResult
from .strategies import original_v2_pullback
from .binance_rate_limit import (
    BINANCE_GLOBAL_BAN,
    BINANCE_RATE_LIMITER,
    BINANCE_REQUEST_WEIGHT_LIMIT_1M,
    BINANCE_REQUEST_WEIGHT_THRESHOLD_RATIO,
    RATE_LIMIT_AWARE_BACKOFF_ENABLED,
    RATE_LIMIT_PROACTIVE_WAIT_SECONDS,
    account_egress_route,
    retry_after_seconds,
)
from .binance_demo import (
    BinanceDemoError,
    account_snapshot as exchange_account_snapshot,
    classify_algo_snapshot_payload,
    decimal_text,
    floor_step,
    normalize_symbol,
    response_rows,
    round_tick,
    validate_levels,
    verify_leverage_response,
    verify_symbol_configuration,
)
from .credential_store import load_live_consent
from .maintenance import (
    MAINTENANCE_SKIP_REASON,
    guard_new_entry,
    is_maintenance_rejection,
    maintenance_blocks_automation,
)
from . import account_reservations
from . import daily_ledger
from .execution_core import (
    HARD_MAX_DAILY_LOSS_USDT,
    DEFAULT_EXECUTION_POLICY,
    HARD_MAX_MARGIN_USDT,
    HARD_MAX_LOSS_PER_TRADE_USDT,
    MANUAL_MARGIN_REQUEST_MAX,
    HARD_MAX_TOTAL_EXPOSURE_USDT,
    configured_min_confidence,
    configured_mtf_allow_either_timeframe,
    LIVE_CLIENT_PREFIX,
    V25_VERSION,
    credential_fingerprint,
    daily_execution_metrics,
    directional_entry_gates,
    evaluate_entry_gates,
    policy_digest,
    position_notional_usdt,
    release_gates,
    release_ready,
    risk_sized_order,
    sanitize_execution_policy,
)
from .exchange_connections import session_account_identity, session_credentials_for_identity, session_credentials_for_request, session_id
from .local_storage import DATA_DIR, migrate_legacy_files
from .trade_review import write_trade_review
from .trade_r_metrics import calculate_r_multiple, initial_entry_risk_usdt
from .liquidation_risk import friendly_reason, isolated_liquidation_risk
from .manual_preview import manual_ticket_preview
from .web_security import env_flag
from . import signal_journal as observation
from . import live_access
from .live_registry import enabled as live_registry_enabled
from .v21_demo import certificate_payload
from .v22_commercial import authenticated_user
from .member_entitlements import subscription_for_request
from .error_monitoring import build_error_event, log_event, schedule_log_event


PersistenceWriteResult = Literal["INSERTED", "UPDATED", "SKIPPED"]


logger = logging.getLogger(__name__)
CLOCK_OFFSET_REUSE_SECONDS = float(os.getenv("LIVE_CLOCK_OFFSET_REUSE_SECONDS", "300"))
_SHARED_CLOCK: dict[str, float | int] = {"offset_ms": 0, "synced_at": 0.0}
AUTOMATION_TELEMETRY_INTERVAL = 30.0
_automation_telemetry_at: dict[str, float] = {}


def automation_telemetry(message: str, *, reason: str | None = None) -> None:
    key = reason or message
    now = time.monotonic()
    if now - _automation_telemetry_at.get(key, 0.0) < AUTOMATION_TELEMETRY_INTERVAL:
        return
    _automation_telemetry_at[key] = now
    logger.info(message)


LIVE_REST_BASE = "https://fapi.binance.com"
LIVE_WS_BASE = "wss://fstream.binance.com/private"
LIVE_ARM_SECONDS = 24 * 60 * 60
LIVE_CONSENT_SECONDS = 24 * 60 * 60
LIVE_AUTO_SESSION_SECONDS = 60 * 60
LIVE_CONSENT_GRACE_SECONDS = 15 * 60
RECONCILE_SECONDS = 10
STOP_INSTALL_MAX_ATTEMPTS = 3
STOP_RETRY_BASE_SECONDS = 1
ORDER_RECONCILIATION_DELAYS_SECONDS = (0.25, 0.75)
MONITORING_CREDENTIALS_STALE_SECONDS = 90
ANALYSIS_TIMEOUT_SECONDS = 15
ADOPTION_PERSISTENCE_RETRY_BACKOFF_SECONDS = (5, 15, 60, 300, 900)
ADOPTION_PERSISTENCE_RETRY_TIMEOUT_SECONDS = 5
ADOPTION_PERSISTENCE_RETRY_STARTED = "ADOPTION_PERSISTENCE_RETRY_STARTED"
ADOPTION_PERSISTENCE_RETRY_SUCCEEDED = "ADOPTION_PERSISTENCE_RETRY_SUCCEEDED"
ADOPTION_PERSISTENCE_RETRY_FAILED = "ADOPTION_PERSISTENCE_RETRY_FAILED"
ADOPTION_PERSISTENCE_RETRY_EXHAUSTED = "ADOPTION_PERSISTENCE_RETRY_EXHAUSTED"
try:
    TRANSIENT_RECONCILIATION_RECOVERY_SECONDS = max(1.0, min(300.0, float(os.getenv("PROTREBOT_TRANSIENT_RECONCILIATION_RECOVERY_SECONDS", "60"))))
except (TypeError, ValueError):
    TRANSIENT_RECONCILIATION_RECOVERY_SECONDS = 60.0
MAX_EVENTS = 500
MAX_PLANS = 250
MAX_CONFIDENCE_REJECTION_HISTORY = 20
MTF_HISTORY_SECONDS = 48 * 60 * 60
MAX_MTF_HISTORY_RECORDS = 100_000
PROVENANCE_STATES = {"NO_PROVENANCE", "PROVISIONAL", "CONFIRMED", "BROKEN"}
PROTECTION_STATES = {"MATCHED", "MISSING", "UNKNOWN"}
MARKET_SCAN_LIMIT = 100
DEEP_ANALYSIS_LIMIT = 50
MIN_24H_QUOTE_VOLUME = 1_000_000.0
MIN_24H_MOVE_PCT = 0.25
BLOCKED_BASE_ASSETS = {"USDC", "FDUSD", "TUSD", "USDP", "DAI", "BUSD", "USD1", "USDE", "USDS"}

PUBLIC_PATHS = {
    "/fapi/v1/time",
    "/fapi/v1/exchangeInfo",
    "/fapi/v1/ticker/price",
    "/fapi/v1/ticker/bookTicker",
    "/fapi/v1/ticker/24hr",
    "/fapi/v1/klines",
}
PRIVATE_PATHS = {
    ("GET", "/fapi/v3/account"),
    ("GET", "/fapi/v3/positionRisk"),
    ("GET", "/fapi/v1/symbolConfig"),
    ("GET", "/fapi/v1/leverageBracket"),
    ("GET", "/fapi/v1/multiAssetsMargin"),
    ("GET", "/fapi/v1/openOrders"),
    ("GET", "/fapi/v1/order"),
    ("GET", "/fapi/v1/openAlgoOrders"),
    ("GET", "/fapi/v1/allOrders"),
    ("GET", "/fapi/v1/allAlgoOrders"),
    ("GET", "/fapi/v1/userTrades"),
    ("GET", "/fapi/v1/income"),
    ("GET", "/fapi/v1/positionSide/dual"),
    ("POST", "/fapi/v1/positionSide/dual"),
    ("POST", "/fapi/v1/leverage"),
    ("POST", "/fapi/v1/marginType"),
    ("POST", "/fapi/v1/order/test"),
    ("POST", "/fapi/v1/order"),
    ("GET", "/fapi/v1/algoOrder"),
    ("POST", "/fapi/v1/algoOrder"),
    ("DELETE", "/fapi/v1/order"),
    ("DELETE", "/fapi/v1/algoOrder"),
}
API_KEY_PATHS = {
    ("POST", "/fapi/v1/listenKey"),
    ("PUT", "/fapi/v1/listenKey"),
    ("DELETE", "/fapi/v1/listenKey"),
}

router = APIRouter(prefix="/api/v25", tags=["V25 Live Guard"])
migrate_legacy_files(("v25_execution_state.json", "v25_execution_state.backup.json"))
STATE_PATH = DATA_DIR / "v25_execution_state.json"
BACKUP_PATH = DATA_DIR / "v25_execution_state.backup.json"


class LiveExchangeError(RuntimeError):
    def __init__(self, message: str, *, http_status: int = 502, exchange_code: int | None = None, unknown_execution: bool = False, timed_out: bool = False, transient_read_failure: bool = False, request_method: str | None = None, request_path: str | None = None, check_key: str | None = None) -> None:
        super().__init__(message)
        self.http_status = http_status
        self.exchange_code = exchange_code
        self.unknown_execution = unknown_execution
        self.timed_out = timed_out
        self.transient_read_failure = transient_read_failure
        self.request_method = request_method
        self.request_path = request_path
        self.check_key = check_key


class MinimumTradeSizeError(LiveExchangeError):
    def __init__(self, symbol: str, sizing_metrics: dict[str, str]) -> None:
        self.symbol = symbol
        self.sizing_metrics = dict(sizing_metrics)
        message = (
            f"{symbol} minimum işlem tutarı: toplam {sizing_metrics['total_notional_usdt']} USDT "
            f"({sizing_metrics['total_quantity']}); TP1 %60 {sizing_metrics['tp1_notional_usdt']} USDT "
            f"({sizing_metrics['tp1_quantity']}); kalan {sizing_metrics['remaining_notional_usdt']} USDT "
            f"({sizing_metrics['remaining_quantity']}); Binance minimumu "
            f"{sizing_metrics['min_notional_usdt']} USDT ve {sizing_metrics['min_qty']} miktar."
        )
        super().__init__(message, http_status=409, check_key="minimum_trade_size")


class LiveRateLimitError(LiveExchangeError):
    def __init__(self, message: str, *, retry_after: int | None = None, exchange_code: int | None = None) -> None:
        super().__init__(message, http_status=429, exchange_code=exchange_code)
        self.retry_after = retry_after


def rate_limit_backoff_seconds(exc: LiveRateLimitError, generic_backoff: int) -> int:
    if RATE_LIMIT_AWARE_BACKOFF_ENABLED and exc.retry_after is not None:
        return exc.retry_after
    return generic_backoff


def account_rate_limit_active(state: dict[str, Any]) -> bool:
    return bool((state.get("account_rate_limit") or {}).get("pending_verification"))


def begin_account_rate_limit_wait(state: dict[str, Any], exc: LiveRateLimitError) -> None:
    now = time.time()
    wait = state.get("account_rate_limit")
    if not isinstance(wait, dict) or not wait.get("pending_verification"):
        protected = bool((state.get("snapshot") or {}).get("positions")) or any(live_plan_is_active(plan) for plan in state.get("plans", {}).values() if isinstance(plan, dict))
        wait = {"first_failure_epoch": now, "grace_seconds": 30 if protected else 120,
                "pending_verification": True, "locked": False, "retry_until_epoch": now}
        state["account_rate_limit"] = wait
    wait["retry_until_epoch"] = max(wait["retry_until_epoch"], now + (exc.retry_after or 30))
    wait["message"] = "Binance hesap sorgusu hız sınırında; ARM süresi korunuyor, yeni girişler hesap yeniden doğrulanana kadar kapalı."
    state["connection"]["last_error"] = wait["message"]
    add_event(state, "LIVE_ACCOUNT_RATE_LIMIT_WAIT", wait["message"], retry_after_seconds=exc.retry_after)


def account_rate_limit_wait_seconds(state: dict[str, Any]) -> float:
    wait = state.get("account_rate_limit") or {}
    if not wait.get("pending_verification"):
        return 0.0
    now = time.time()
    deadline = wait["first_failure_epoch"] + wait["grace_seconds"]
    if now >= deadline and not wait.get("locked"):
        if float(state.get("armed_until") or 0) > 0 or state["auto"].get("enabled"):
            lock_live_execution(state, "BINANCE_ACCOUNT_RATE_LIMITED")
            state["live_lock_reason"]["message"] = "Binance hesap doğrulama kesintisi uzun sürdüğü için ARM iptal edildi; Stop/TP ve hesap durumunu kontrol edin."
        wait["locked"] = True
        wait["message"] = "Binance hesap doğrulama kesintisi uzun sürdüğü için ARM iptal edildi; Stop/TP ve hesap durumunu kontrol edin."
        state["connected"] = False
    remaining = max(0.0, wait["retry_until_epoch"] - now)
    return remaining if wait.get("locked") else min(remaining, max(0.0, deadline - now))


def record_live_lock_reason(state: dict[str, Any], code: str) -> None:
    messages = {
        "TRANSIENT_MARKET_DATA_FAILURE": "Piyasa verisi alınamadığı için ARM iptal edildi.",
        "RECONCILIATION_FAILURE": "Binance hesap ve pozisyon bilgileri doğrulanamadığı için ARM iptal edildi.",
        "USER_SESSION_EXPIRED_OR_UNPROVEN": "Kullanıcı oturumu sona erdiği veya doğrulanamadığı için ARM iptal edildi.",
        "SESSION_REVOKED_OR_AUTHORITY_UNAVAILABLE": "Oturum kapandı, bot durdu. Tekrar giriş yapıp botu yeniden başlatabilirsin; açık pozisyonların stop ve hedefleri yerinde.",
        "ARM_EXPIRED": "ARM izin süresi doldu; yeniden onay gerekiyor.",
        "USER_DISARM": "ARM sizin durdurma isteğinizle iptal edildi.",
        "POLICY_CHANGED": "Risk limitleri değiştiği için onaylar ve ARM iptal edildi.",
        "CONSENT_REVOKED": "Canlı işlem risk izni iptal edildiği için ARM kapatıldı.",
        "CONSENT_RENEWED": "24 saatlik risk izni yeniden verildiği için önceki ARM sıfırlandı; ARM adımını yeniden onaylayın.",
        "SERVER_RESTART": "Sunucu yeniden başladığı için ARM iptal edildi; canlı giriş yetkisi yeniden onaylanmalı.",
        "BINANCE_MARKET_RATE_LIMITED": "Binance piyasa verisi hız sınırına ulaştığı için ARM iptal edildi; bildirilen bekleme süresi uygulanıyor.",
        "BINANCE_ACCOUNT_RATE_LIMITED": "Binance hesap sorgusu hız sınırına ulaştığı için ARM iptal edildi; hesap durumu yeniden doğrulanmalı.",
    }
    state["live_lock_reason"] = {
        "code": code,
        "message": messages.get(code, "Canlı işlem güvenlik kontrolü nedeniyle kilitlendi; ARM iptal edildi."),
        "at": now_iso(),
    }


# Oturum kaynaklı kilit: bot durur (ARM, otomasyon ve Original oturumu kapanır) ama acil durdurma
# bayrağı açılmaz. Emir belirsizliği yoktur; kullanıcı tekrar giriş yapıp normal başlatma adımlarıyla
# (2FA'lı acil durdurma kaldırma olmadan) yeniden başlatır. Açık pozisyonların stop/TP'si borsada kalır.
SESSION_LOCK_REASONS = frozenset({"SESSION_REVOKED_OR_AUTHORITY_UNAVAILABLE", "USER_SESSION_EXPIRED_OR_UNPROVEN"})


def lock_live_execution(
    state: dict[str, Any],
    reason: str,
    *,
    unknown: bool = False,
    symbol: str | None = None,
    client_id: str | None = None,
    preserve_original_session: bool = False,
) -> None:
    from . import original_v2_live
    # Oturum kilidi, önceden var olan belirsiz emir/uzlaştırma durumunu silmez (yeni belirsizlik olayı da üretmez).
    keep_unknown = reason in SESSION_LOCK_REASONS and (state.get("execution_state") == "UNKNOWN" or bool(state.get("reconciliation_required")))
    if original_v2_live.running(state) and not preserve_original_session:
        original_v2_live.pause(state, reason)
    record_live_lock_reason(state, reason)
    state["armed_until"] = 0.0
    state["real_trading_locked"] = True
    state["live_auto_trade"] = False
    state["auto"].update({"enabled": False, "session_until": 0.0})
    state["execution_state"] = "UNKNOWN" if unknown or keep_unknown else "LOCKED"
    state["reconciliation_required"] = bool(unknown or keep_unknown)
    state.setdefault("emergency", {"active": False, "triggered_at": None, "reason": ""})
    if reason not in SESSION_LOCK_REASONS:
        state["emergency"].update({"active": True, "triggered_at": now_iso(), "reason": reason})
    if reason in {"KILL_SWITCH_TRIGGERED", "AUTO_EXCEPTION", "RECONCILIATION_FAILURE", "POSITION_SYNC_MISMATCH"}:
        schedule_log_event(state.get("_app"), build_error_event(
            source="backend", service="trading_engine", kind="LiveExecutionLock", code=reason,
            severity="CRITICAL", message=f"Live execution locked: {reason}.",
            context={"symbol": symbol, "client_order_id_suffix": str(client_id or "")[-8:] or None, "unknown_execution": unknown},
        ))
    add_event(
        state,
        "LIVE_UNKNOWN_EXECUTION" if unknown else "LIVE_FAIL_CLOSED",
        "Canlı yürütme belirsiz; yeni emirler kilitlendi ve manuel uzlaştırma gerekiyor." if unknown else "Canlı yürütme güvenlik nedeniyle kilitlendi.",
        reason=reason,
        execution_state=state["execution_state"],
        symbol=symbol,
        client_order_id_suffix=str(client_id or "")[-8:] or None,
        reconciliation_required=bool(unknown),
        unknown_execution=unknown,
    )


# Locks caused by temporary read/session conditions, never by an uncertain order.
# Once a fresh account snapshot succeeds with no unresolved execution evidence,
# the emergency latch is released; trading stays LOCKED and must be re-ARMed.
AUTO_CLEARABLE_EMERGENCY_REASONS = frozenset({
    "BINANCE_ACCOUNT_RATE_LIMITED",
    "BINANCE_MARKET_RATE_LIMITED",
    "LIVE_CREDENTIALS_UNAVAILABLE",
    "SESSION_REVOKED_OR_AUTHORITY_UNAVAILABLE",
    "USER_SESSION_EXPIRED_OR_UNPROVEN",
})


def clear_transient_emergency_after_clean_snapshot(state: dict[str, Any]) -> bool:
    emergency = state.get("emergency") if isinstance(state.get("emergency"), dict) else {}
    reason = emergency.get("reason")
    if emergency.get("active") is not True or reason not in AUTO_CLEARABLE_EMERGENCY_REASONS:
        return False
    if state.get("execution_state") == "UNKNOWN" or state.get("reconciliation_required"):
        return False
    if unresolved_execution_evidence(state, clean_reconciliation_snapshot=True):
        return False
    emergency.update({"active": False, "reason": f"{reason}_RECOVERED"})
    state["execution_state"] = "LOCKED"
    state["real_trading_locked"] = True
    add_event(
        state,
        "LIVE_EMERGENCY_AUTO_CLEARED",
        "Geçici kilit nedeni düzeldi ve Binance hesabı yeniden doğrulandı; acil durdurma kalktı. Canlı işlem için ARM yeniden onaylanmalı.",
        reason=reason,
    )
    logger.warning("LIVE_EMERGENCY_AUTO_CLEARED reason=%s", reason)
    return True


def unresolved_execution_evidence(
    state: dict[str, Any], *, clean_reconciliation_snapshot: bool = False,
    allow_confirmed_active_plans: bool = False,
    settled_symbols: set[str] | None = None,
    reasons: list[str] | None = None,
) -> bool:
    """Return whether state contains evidence of an unresolved LIVE execution.

    settled_symbols: tam ve temiz Binance görüntüsünde pozisyonu da açık emri de olmayan coinler. Bu coinlerdeki
    KAPANMIŞ planların eski koruma/sahiplik etiketi artık bir riski temsil etmez; yalnız bu durumda yok sayılır.
    reasons: verilirse, True dönmeden önce kullanıcıya gösterilecek kısa sebep eklenir."""
    def found(reason: str) -> bool:
        if reasons is not None:
            reasons.append(reason)
        return True
    closed_statuses = {"KAPANDI", "İPTAL", "CLOSED", "CANCELLED", "CLOSED_CONFIRMED"}
    events = state.get("events") if isinstance(state.get("events"), list) else []
    for event in events:
        if not isinstance(event, dict):
            continue
        kind = str(event.get("kind") or "")
        if kind == "UNKNOWN_ORDER_RECONCILED":
            break
        if kind in {"UNKNOWN_ORDER_STATE", "LIVE_EXCEPTION_UNKNOWN"}:
            return found(f"çözülmemiş olay {kind}" + (f" ({event.get('symbol')})" if event.get("symbol") else ""))
        if kind == "LIVE_UNKNOWN_EXECUTION":
            if (
                clean_reconciliation_snapshot
                and event.get("reason") == "RECONCILIATION_FAILURE"
                and not event.get("symbol")
            ):
                continue
            if event.get("unknown_execution") is True or event.get("reason") != "RECONCILIATION_FAILURE":
                return found(f"çözülmemiş olay LIVE_UNKNOWN_EXECUTION ({event.get('symbol') or event.get('reason') or '?'})")

    plans = state.get("plans") if isinstance(state.get("plans"), dict) else {}
    active_plan_ids: set[str] = set()
    for plan_id, plan in plans.items():
        if not isinstance(plan, dict):
            continue
        status = str(plan.get("status") or "").upper()
        symbol = normalize_symbol(str(plan.get("symbol") or ""))
        closed = status in closed_statuses
        if not closed:
            active_plan_ids.add(str(plan_id))
        if closed and settled_symbols is not None and symbol and symbol in settled_symbols:
            continue
        if plan.get("provenance_state") not in {None, "CONFIRMED"} or plan.get("protection_state") == "UNKNOWN":
            return found(f"{symbol or '?'} planı ({status or 'durum yok'}): sahiplik/koruma doğrulanmadı")
        if plan.get("protection_cleanup_state") in {"UNKNOWN", "RETRY_REQUIRED"}:
            return found(f"{symbol or '?'} planı ({status or 'durum yok'}): koruma emri temizliği bekliyor")
    if active_plan_ids and not allow_confirmed_active_plans:
        symbols = sorted({str(plans[i].get("symbol") or "?") for i in active_plan_ids if isinstance(plans.get(i), dict)})
        return found(f"açık plan Binance ile birebir eşleşmedi ({', '.join(symbols[:5])})")

    intents = state.get("intents") if isinstance(state.get("intents"), dict) else {}
    for intent_id, intent in intents.items():
        if not isinstance(intent, dict):
            continue
        client_id = str(intent.get("client_order_id") or "")
        if not client_id.startswith(LIVE_CLIENT_PREFIX):
            continue
        resolved = any(
            str(plan.get("intent_id") or "") == str(intent_id)
            or str(plan.get("entry_client_order_id") or "") == client_id
            for plan in plans.values()
            if isinstance(plan, dict)
        )
        if not resolved or (active_plan_ids and not allow_confirmed_active_plans):
            return found(f"{str(intent.get('symbol') or '?').upper()}: sonucu belli olmayan emir niyeti")
    return False


def reconciliation_blockers(state: dict[str, Any]) -> list[str]:
    """Uzlaştırmanın neden temiz çıkmadığını kullanıcıya gösterilecek kısa maddeler olarak döndürür (yalnız okur)."""
    out: list[str] = []
    if state.get("clean_reconciliation_block"):
        out.append(str(state["clean_reconciliation_block"]))
    emergency = state.get("emergency") if isinstance(state.get("emergency"), dict) else {}
    if emergency.get("reason"):
        out.append(f"kilit sebebi: {emergency.get('reason')}")
    events = state.get("events") if isinstance(state.get("events"), list) else []
    for event in events:
        if not isinstance(event, dict):
            continue
        kind = str(event.get("kind") or "")
        if kind == "UNKNOWN_ORDER_RECONCILED":
            break
        if kind == "LIVE_UNKNOWN_EXECUTION" and event.get("reason") == "RECONCILIATION_FAILURE" and not event.get("symbol"):
            continue  # temiz uzlaştırmada engel sayılmaz (unresolved_execution_evidence ile aynı kural)
        if kind in {"UNKNOWN_ORDER_STATE", "LIVE_EXCEPTION_UNKNOWN", "LIVE_UNKNOWN_EXECUTION"}:
            out.append(f"çözülmemiş olay: {kind}" + (f" ({event.get('symbol')})" if event.get("symbol") else ""))
            break
    plans = state.get("plans") if isinstance(state.get("plans"), dict) else {}
    for plan in plans.values():
        if not isinstance(plan, dict) or not live_plan_is_active(plan):
            continue
        symbol = str(plan.get("symbol") or "?").upper()
        if plan.get("provenance_state") not in {None, "CONFIRMED"}:
            out.append(f"{symbol}: pozisyonun sahibi doğrulanamadı")
        elif plan.get("protection_state") != "MATCHED" or not protection_reason_ok(plan):
            out.append(f"{symbol}: stop/hedef emirleri Binance'te birebir eşleşmedi ({plan.get('protection_state') or 'bilinmiyor'})")
        elif plan.get("mutation_policy") == "READ_ONLY_EXTERNAL":
            out.append(f"{symbol}: dışarıdan açılmış pozisyon (sistem yönetmiyor)")
    intents = state.get("intents") if isinstance(state.get("intents"), dict) else {}
    for intent in intents.values():
        if isinstance(intent, dict) and str(intent.get("client_order_id") or "").startswith(LIVE_CLIENT_PREFIX):
            out.append(f"{str(intent.get('symbol') or '?').upper()}: sonucu belli olmayan emir niyeti")
    return out[:6]


def positions_fully_accounted_by_confirmed_plans(state: dict[str, Any], snapshot: dict[str, Any]) -> bool:
    """True only when every open position AND every bot-owned order belongs to a live, fully
    confirmed, exactly-protected plan. Anything unexplained keeps the lock."""
    plans = state.get("plans") if isinstance(state.get("plans"), dict) else {}
    active: dict[str, dict[str, Any]] = {}
    for plan in plans.values():
        if not isinstance(plan, dict) or not live_plan_is_active(plan):
            continue
        symbol = normalize_symbol(str(plan.get("symbol") or ""))
        if (
            not symbol
            or plan.get("provenance_state") != "CONFIRMED"
            or plan.get("mutation_policy") == "READ_ONLY_EXTERNAL"
            or plan.get("protection_state") != "MATCHED"
            or not protection_reason_ok(plan)
            or plan.get("protection_cleanup_state") in {"UNKNOWN", "RETRY_REQUIRED"}
        ):
            return False
        active[symbol] = plan
    if not active:
        return False
    position_symbols = {
        normalize_symbol(str(row.get("symbol") or ""))
        for row in snapshot.get("positions", [])
        if normalize_symbol(str(row.get("symbol") or ""))
    }
    if position_symbols != set(active):
        return False
    for row in [*snapshot.get("open_orders", []), *snapshot.get("open_algo_orders", [])]:
        owned = any(
            str(row.get(key) or "").startswith(LIVE_CLIENT_PREFIX)
            for key in ("clientOrderId", "client_order_id", "clientAlgoId", "client_algo_id")
        )
        if owned and normalize_symbol(str(row.get("symbol") or "")) not in active:
            return False
    return True


def lock_reconciliation_failure(state: dict[str, Any]) -> None:
    """Fail closed after reconciliation without claiming an unknown order."""
    auto = state.get("auto") if isinstance(state.get("auto"), dict) else {}
    session_until = float(auto.get("session_until") or 0)
    auto_session_was_active = bool(auto.get("enabled")) and session_until > time.time()
    state["transient_reconciliation"] = {
        "failed_at_epoch": time.time(),
        "auto_session_was_active": auto_session_was_active,
        "auto_session_until": session_until if auto_session_was_active else 0.0,
    } if auto_session_was_active else None
    schedule_log_event(state.get("_app"), build_error_event(source="backend", service="trading_engine", kind="PositionSyncError", code="POSITION_SYNC_MISMATCH", severity="CRITICAL", message="Exchange position state does not match the local execution state."))
    lock_live_execution(state, "RECONCILIATION_FAILURE", unknown=False)
    state["armed_until"] = 0.0
    state["real_trading_locked"] = True
    state["live_auto_trade"] = False
    state["auto"].update({"enabled": False, "session_until": 0.0})
    state["execution_state"] = "LOCKED"
    state["reconciliation_required"] = True


def clear_clean_reconciliation_state(state: dict[str, Any], snapshot: dict[str, Any]) -> bool:
    """Clear only a stale technical UNKNOWN after a complete clean snapshot."""
    def blocked(reason: str) -> bool:
        # Kullanıcıya gösterilecek: temiz uzlaştırmanın hangi adımda durduğu (yalnız teşhis; karar değişmez).
        state["clean_reconciliation_block"] = reason[:400]
        return False
    state.pop("clean_reconciliation_block", None)
    emergency = state.get("emergency") if isinstance(state.get("emergency"), dict) else {}
    if emergency.get("reason") not in {"RECONCILIATION_FAILURE", "LIVE_EXCEPTION"}:
        return blocked(f"kilit türü otomatik temizlenemez ({emergency.get('reason') or 'bilinmiyor'})")
    if state.get("execution_state") not in {"UNKNOWN", "LOCKED"} or (not state.get("reconciliation_required") and emergency.get("reason") != "LIVE_EXCEPTION"):
        return blocked("yürütme durumu temizlemeye uygun değil")
    required_snapshot_keys = {
        "wallet_balance",
        "available_balance",
        "positions",
        "open_orders",
        "open_algo_orders",
        "open_algo_orders_available",
        "algo_orders_quality",
    }
    if not isinstance(snapshot, dict) or not required_snapshot_keys.issubset(snapshot):
        return blocked("Binance hesap görüntüsü eksik geldi")
    if any(not isinstance(snapshot.get(key), list) for key in ("positions", "open_orders", "open_algo_orders")):
        return blocked("Binance hesap görüntüsü eksik geldi")
    for balance_key in ("wallet_balance", "available_balance"):
        balance = snapshot.get(balance_key)
        if isinstance(balance, bool) or not isinstance(balance, (int, float, Decimal)) or not math.isfinite(float(balance)):
            return blocked("Binance bakiye bilgisi okunamadı")
    if snapshot.get("open_algo_orders_available") is not True or snapshot.get("algo_orders_quality") not in {"VALID_EMPTY", "VALID_ORDERS"}:
        return blocked("Binance koşullu (stop/hedef) emir listesi okunamadı")
    collection_fields = {
        "positions": {"symbol", "position_side", "direction", "quantity"},
        "open_orders": {"symbol", "order_id", "client_order_id", "side", "type", "status"},
        "open_algo_orders": {"symbol", "algo_id", "client_algo_id", "side", "type", "status"},
    }
    for collection, required_fields in collection_fields.items():
        for row in snapshot[collection]:
            if not isinstance(row, dict) or not required_fields.issubset(row):
                return blocked("Binance emir/pozisyon satırı eksik alanla geldi")
    position_symbols = {
        normalize_symbol(str(row.get("symbol") or ""))
        for row in snapshot["positions"]
        if normalize_symbol(str(row.get("symbol") or ""))
    }
    # Emir gönderilemeden kalan niyetler: o coinde ne pozisyon ne açık emir ne plan varsa kesin olarak sonuçsuzdur.
    # Bu temizlik hesabın geri kalanından bağımsızdır; aksi halde başka bir uyumsuzluk varken de sonsuza dek takılı kalırlar.
    order_symbols = {
        normalize_symbol(str(row.get("symbol") or ""))
        for row in [*snapshot["open_orders"], *snapshot["open_algo_orders"]]
        if normalize_symbol(str(row.get("symbol") or ""))
    }
    plans = state.get("plans") if isinstance(state.get("plans"), dict) else {}
    intents = state.get("intents") if isinstance(state.get("intents"), dict) else {}
    stale_intent_ids = [
        str(intent_id)
        for intent_id, intent in intents.items()
        if isinstance(intent, dict)
        and normalize_symbol(str(intent.get("symbol") or ""))
        and normalize_symbol(str(intent.get("symbol") or "")) not in position_symbols
        and normalize_symbol(str(intent.get("symbol") or "")) not in order_symbols
        and not any(
            isinstance(plan, dict)
            and str(plan.get("status") or "").upper() not in {"KAPANDI", "İPTAL", "CLOSED", "CANCELLED", "CLOSED_CONFIRMED"}
            and (
                str(plan.get("intent_id") or "") == str(intent_id)
                or (intent.get("client_order_id") and str(plan.get("entry_client_order_id") or "") == str(intent.get("client_order_id") or ""))
            )
            for plan in plans.values()
        )
    ]
    for intent_id in stale_intent_ids:
        intents.pop(intent_id, None)
    if stale_intent_ids:
        add_event(
            state,
            "STALE_PRE_SUBMISSION_INTENTS_CLEARED",
            "Temiz Binance snapshotında pozisyon, emir veya plan karşılığı olmayan giriş niyetleri temizlendi.",
            count=len(stale_intent_ids),
        )
    accounted = emergency.get("reason") == "RECONCILIATION_FAILURE" and positions_fully_accounted_by_confirmed_plans(state, snapshot)
    unaccounted = sorted({
        normalize_symbol(str(row.get("symbol") or "")) or "?"
        for row in [*snapshot["open_orders"], *snapshot["open_algo_orders"]]
        if any(
            str(row.get(key) or "").startswith(LIVE_CLIENT_PREFIX)
            for key in ("clientOrderId", "client_order_id", "clientAlgoId", "client_algo_id")
        )
    }) if not accounted else []
    if unaccounted:
        position_list = sorted(position_symbols)
        return blocked(
            "sistemin açtığı stop/hedef emirleri açık işlemlerle birebir eşleşmedi"
            f" (emir: {', '.join(unaccounted[:5])}; Binance pozisyonları: {', '.join(position_list[:5]) or 'yok'})"
        )
    diagnostic = latest_reconciliation_diagnostic(state) or {}
    clean_credential_precondition_failure = bool(
        diagnostic.get("reconciliation_stage") == "automatic_cycle"
        and "Canlı API bağlantısı aktif değil." in str(diagnostic.get("exception_message") or "")
        and not snapshot["positions"]
        and not snapshot["open_orders"]
        and not snapshot["open_algo_orders"]
        and not state.get("plans")
        and not state.get("intents")
    )
    evidence_reasons: list[str] = []
    if unresolved_execution_evidence(
        state, clean_reconciliation_snapshot=True, allow_confirmed_active_plans=accounted,
        settled_symbols={
            normalize_symbol(str(plan.get("symbol") or ""))
            for plan in plans.values() if isinstance(plan, dict)
        } - position_symbols - order_symbols,
        reasons=evidence_reasons,
    ) and not clean_credential_precondition_failure:
        return blocked(evidence_reasons[0] if evidence_reasons else "çözülmemiş yürütme kaydı veya doğrulanmamış plan var")
    if stale_intent_ids:
        add_event(
            state,
            "UNKNOWN_ORDER_RECONCILED",
            "Pre-submission hata sonrası kalan belirsiz yürütme kaydı temiz Binance snapshotıyla uzlaştırıldı.",
        )
    transient = state.get("transient_reconciliation") if isinstance(state.get("transient_reconciliation"), dict) else None
    failed_at = float(transient.get("failed_at_epoch") or 0) if transient else 0.0
    recovery_deadline = failed_at + TRANSIENT_RECONCILIATION_RECOVERY_SECONDS
    auto_session_until = float(transient.get("auto_session_until") or 0) if transient else 0.0
    auto_recovered = bool(
        transient
        and transient.get("auto_session_was_active") is True
        and failed_at > 0
        and time.time() <= recovery_deadline
        and auto_session_until > time.time()
    )
    state["execution_state"] = "LOCKED"
    state["reconciliation_required"] = False
    state["real_trading_locked"] = not auto_recovered
    state["live_auto_trade"] = False
    state["armed_until"] = 0.0
    state["auto"].update({"enabled": False, "session_until": 0.0})
    state["emergency"].update({"active": False, "reason": "RECONCILIATION_CLEAN"})
    add_event(state, "RECONCILIATION_CLEAN", "Tam ve temiz canlı hesap uzlaştırması tamamlandı; canlı işlem kilidi korunuyor.")
    if auto_recovered:
        state["real_trading_locked"] = False
        state["live_auto_trade"] = True
        state["auto"].update({"enabled": True, "session_until": auto_session_until, "last_skip_reason": None, "last_error": None})
        add_event(
            state,
            "AUTO_RECOVERED_FROM_TRANSIENT_RECONCILIATION",
            "Geçici reconciliation kesintisi temiz snapshot ile pencere içinde düzeldi; Auto Trade devam ediyor.",
            recovery_window_seconds=TRANSIENT_RECONCILIATION_RECOVERY_SECONDS,
            failed_at_epoch=failed_at,
        )
    state["transient_reconciliation"] = None
    return True


TRANSIENT_READ_PATHS = PUBLIC_PATHS | {
    "/fapi/v3/account",
    "/fapi/v3/positionRisk",
    "/fapi/v1/income",
    "/fapi/v1/symbolConfig",
    "/fapi/v1/leverageBracket",
    "/fapi/v1/multiAssetsMargin",
    "/fapi/v1/openOrders",
    "/fapi/v1/openAlgoOrders",
    "/fapi/v1/positionSide/dual",
}
TRANSIENT_READ_ERRORS = (
    httpx.RemoteProtocolError,
    httpx.ConnectError,
    httpx.ConnectTimeout,
    httpx.ReadTimeout,
    httpx.PoolTimeout,
)


def is_transient_read_request(method: str, path: str, error: BaseException | None = None) -> bool:
    return method.upper() == "GET" and path in TRANSIENT_READ_PATHS and (error is None or isinstance(error, TRANSIENT_READ_ERRORS))


def mark_transient_market_data_failure(state: dict[str, Any], error: LiveExchangeError) -> bool:
    if not error.transient_read_failure:
        return False
    auto = state.get("auto") if isinstance(state.get("auto"), dict) else {}
    session_until = float(auto.get("session_until") or 0)
    if not bool(auto.get("enabled")) or session_until <= time.time():
        return False
    state["transient_market_data"] = {
        "failed_at_epoch": time.time(),
        "auto_session_until": session_until,
        "method": error.request_method,
        "endpoint": error.request_path,
        "error_type": type(error.__cause__).__name__ if error.__cause__ else None,
    }
    lock_live_execution(
        state,
        "TRANSIENT_MARKET_DATA_FAILURE",
        unknown=False,
        preserve_original_session=True,
    )
    state["armed_until"] = 0.0
    state["execution_state"] = "LOCKED"
    state["reconciliation_required"] = False
    return True


def transient_market_data_recovery_active(state: dict[str, Any]) -> bool:
    if not isinstance(state, dict):
        return False
    transient = state.get("transient_market_data") if isinstance(state.get("transient_market_data"), dict) else None
    if not transient:
        return False
    now = time.time()
    return (
        now <= float(transient.get("failed_at_epoch") or 0) + TRANSIENT_RECONCILIATION_RECOVERY_SECONDS
        and float(transient.get("auto_session_until") or 0) > now
    )


def recover_transient_market_data(state: dict[str, Any], method: str, path: str) -> bool:
    if not isinstance(state, dict):
        return False
    transient = state.get("transient_market_data") if isinstance(state.get("transient_market_data"), dict) else None
    if not transient or not is_transient_read_request(method, path):
        return False
    session_until = float(transient.get("auto_session_until") or 0)
    if not transient_market_data_recovery_active(state):
        state["transient_market_data"] = None
        return False
    if unresolved_execution_evidence(state, clean_reconciliation_snapshot=True):
        return False
    state["execution_state"] = "LOCKED"
    state["reconciliation_required"] = False
    state["real_trading_locked"] = False
    state["live_auto_trade"] = True
    state["auto"].update({"enabled": True, "session_until": session_until, "last_skip_reason": None, "last_error": None})
    state["emergency"].update({"active": False, "reason": "TRANSIENT_MARKET_DATA_RECOVERED"})
    add_event(
        state,
        "AUTO_RECOVERED_FROM_TRANSIENT_MARKET_DATA",
        "Geçici salt-okunur veri kesintisi sonraki başarılı okumayla düzeldi; Auto Trade devam ediyor.",
        endpoint=transient.get("endpoint"),
        failed_at_epoch=transient.get("failed_at_epoch"),
    )
    state["transient_market_data"] = None
    return True


class PolicyUpdate(BaseModel):
    totp_code: str | None = Field(default=None, min_length=6, max_length=32, repr=False)
    understood: bool = Field(default=False, strict=True)
    allowed_symbols: list[str] | None = None
    interval: Literal["1m", "5m", "15m", "1h", "4h"] | None = None
    allow_long: bool | None = None
    allow_short: bool | None = None
    max_margin_per_trade: float | None = Field(default=None, ge=5, le=HARD_MAX_MARGIN_USDT)
    max_loss_per_trade: float | None = Field(default=None, ge=0.5, le=25)
    max_leverage: int | None = Field(default=None, ge=1, le=50)
    max_positions: int | None = Field(default=None, ge=1, le=5)
    max_same_direction_positions: int | None = Field(default=None, ge=1, le=5)
    max_direction_exposure_usdt: float | None = Field(default=None, gt=0, le=HARD_MAX_TOTAL_EXPOSURE_USDT, allow_inf_nan=False)
    max_total_exposure_usdt: float | None = Field(default=None, ge=25, le=HARD_MAX_TOTAL_EXPOSURE_USDT)
    daily_loss_limit: float | None = Field(default=None, ge=5, le=HARD_MAX_DAILY_LOSS_USDT)
    daily_trade_limit: int | None = Field(default=None, ge=1, le=12)
    consecutive_loss_limit: int | None = Field(default=None, ge=1, le=10)
    min_confidence: int | None = Field(default=None, ge=70, le=95)
    max_trap_score: int | None = Field(default=None, ge=10, le=60)
    max_spread_bps: float | None = Field(default=None, ge=0.5, le=25)
    max_stop_distance_pct: float | None = Field(default=None, ge=0.25, le=5)
    atr_stop_multiplier: float | None = Field(default=None, ge=0.5, le=3)
    liquidation_buffer_pct: float | None = Field(default=None, ge=0.05, le=5, allow_inf_nan=False)
    fee_bps_per_side: float | None = Field(default=None, ge=0, le=25)
    slippage_bps_per_side: float | None = Field(default=None, ge=0, le=30)
    minimum_net_reward_usdt: float | None = Field(default=None, ge=0, le=25)
    scan_seconds: int | None = Field(default=None, ge=30, le=300)


class Confirmation(BaseModel):
    confirmation: str = Field(default="ANLADIM", min_length=1, max_length=80)
    understood: bool = Field(default=False, strict=True)
    totp_code: str | None = Field(default=None, min_length=6, max_length=32, repr=False)


class AutoStartConfirmation(Confirmation):
    totp_code: str | None = Field(default=None, max_length=32, repr=False)


class LiveOrderRequest(BaseModel):
    symbol: str = Field(min_length=5, max_length=20)
    direction: Literal["LONG", "SHORT"]
    order_type: Literal["MARKET", "LIMIT"] = "MARKET"
    margin_usdt: float = Field(ge=5, le=MANUAL_MARGIN_REQUEST_MAX)
    leverage: int = Field(ge=1, le=50)
    limit_price: float | None = Field(default=None, gt=0)
    stop_loss: float | None = Field(default=None, gt=0)
    # Yalnız MANUEL emir: kullanıcı bilerek stopsuz açar (stop sonradan "açık işlemler"den eklenebilir).
    no_stop: bool = False
    # Yalnız MANUEL emir: kullanıcı bilerek hedefsiz açar (kâr hedefi sonradan konmaz; pozisyonu kendisi kapatır ya da stop kapatır).
    no_targets: bool = False
    tp1: float | None = Field(default=None, gt=0)
    tp2: float | None = Field(default=None, gt=0)
    tp3: float | None = Field(default=None, gt=0)
    atr: float | None = Field(default=None, gt=0)
    intent_id: str | None = Field(default=None, min_length=8, max_length=96)
    # Yalnız MANUEL emir: hedef payları (TP1-TP2-TP3, %) ve LIMIT emrin otomatik iptal süresi (dakika; yoksa süresiz).
    tp_split: Literal["60-20-20", "50-30-20", "40-30-30", "34-33-33"] = "60-20-20"
    limit_expiry_minutes: Literal[60, 240, 1440] | None = None
    # Yalnız MANUEL PİYASA emri: kullanıcının Al/Sat'a bastığında ekranda gördüğü fiyat (Al için satıcı/ask, Sat için alıcı/bid)
    # ve izin verdiği en çok kayma (%). Binance'e gitmeden hemen önce güncel fiyatla karşılaştırılır; fazla kötüleştiyse emir gönderilmez.
    seen_price: float | None = Field(default=None, gt=0)
    max_slippage_pct: float | None = Field(default=None, ge=0.01, le=2.0)

    @model_validator(mode="after")
    def _stop_or_no_stop(self) -> "LiveOrderRequest":
        if self.no_stop:
            self.stop_loss = None  # stopsuz emirde gönderilen stop yok sayılır; belirsizlik bırakılmaz
        elif self.stop_loss is None:
            raise ValueError("stop_loss zorunludur (stopsuz açmak için no_stop=true gönderin).")
        if self.no_targets:
            self.tp1 = self.tp2 = self.tp3 = None  # hedefsiz emirde gönderilen hedefler yok sayılır; belirsizlik bırakılmaz
        elif self.tp1 is None or self.tp2 is None or self.tp3 is None:
            raise ValueError("tp1, tp2 ve tp3 zorunludur (hedefsiz açmak için no_targets=true gönderin).")
        return self


class ManualPreviewRequest(BaseModel):
    """Emir ön hesabı: emir göndermez. Stop ve hedefler yüzde olarak gelir; fiyata reference_price üzerinden çevrilir
    (ekran emri gönderirken de aynı referansı kullanır)."""
    symbol: str = Field(min_length=5, max_length=20)
    order_type: Literal["MARKET", "LIMIT"] = "MARKET"
    margin_usdt: float = Field(gt=0, le=MANUAL_MARGIN_REQUEST_MAX)
    leverage: int = Field(ge=1, le=50)
    reference_price: float = Field(gt=0)
    limit_price: float | None = Field(default=None, gt=0)
    stop_pct: float = Field(default=0, ge=0, le=50)
    tp_pcts: list[float] = Field(default_factory=list, max_length=3)
    tp_split: Literal["60-20-20", "50-30-20", "40-30-30", "34-33-33"] = "60-20-20"
    max_slippage_pct: float = Field(default=0.1, ge=0, le=2.0)

    @model_validator(mode="after")
    def _shape(self) -> "ManualPreviewRequest":
        if self.tp_pcts and (len(self.tp_pcts) != 3 or any(not (0 < item <= 100) for item in self.tp_pcts)):
            raise ValueError("tp_pcts boş ya da 3 pozitif yüzde olmalı.")
        if self.order_type == "LIMIT" and self.limit_price is None:
            raise ValueError("LIMIT ön hesabı için limit_price gerekir.")
        return self


class RiskPreviewRequest(BaseModel):
    entry: float = Field(gt=0)
    stop_loss: float = Field(gt=0)
    margin_usdt: float = Field(ge=5, le=MANUAL_MARGIN_REQUEST_MAX)
    leverage: int = Field(ge=1, le=50)
    atr: float | None = Field(default=None, gt=0)
    manual: bool = False


class AdoptExternalPositionPreviewRequest(BaseModel):
    symbol: str = Field(min_length=5, max_length=20)


class AdoptExternalPositionRequest(BaseModel):
    symbol: str = Field(min_length=5, max_length=20)
    confirm_token: str = Field(min_length=64, max_length=64)


class ManualLiveOrderRequest(LiveOrderRequest):
    # Boş olabilir: hesapta "tek tıkla" ayarı açıksa sunucu yazı beklemez (bkz. require_confirmation_or_one_click).
    confirmation: str = Field(default="", max_length=64)


class CloseRequest(BaseModel):
    plan_id: str = Field(min_length=6, max_length=64)
    confirmation: str = Field(default="", max_length=64)
    # Kullanıcının kapat'a bastığında ekranda gördüğü canlı fiyat. Varsa önce bu fiyattan limit (reduce-only) gider.
    limit_price: float | None = Field(default=None, gt=0, allow_inf_nan=False)


class EmergencyRequest(BaseModel):
    confirmation: str = Field(min_length=1, max_length=64)
    close_tracked_positions: bool = True


class EmergencyClearRequest(BaseModel):
    confirmation: str = Field(min_length=1, max_length=64)
    totp_code: str | None = Field(default=None, min_length=6, max_length=32, repr=False)
    # İkinci adım: hesap doğrulaması temiz çıkmayınca kullanıcıya engeller gösterilir; "buna rağmen kaldır" onayı bu bayrakla gelir.
    # Yalnız aynı kullanıcının az önce 2FA ile başlattığı (bekleyen) bir kaldırma isteğine devam eder; 2FA tekrar istenmez.
    force_after_warning: bool = False


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def prune_mtf_decision_history(records: Any, *, now_epoch: float | None = None) -> list[dict[str, Any]]:
    """Keep timestamped MTF decisions inside the rolling persistence window."""
    if not isinstance(records, list):
        return []
    cutoff = (time.time() if now_epoch is None else float(now_epoch)) - MTF_HISTORY_SECONDS
    kept: list[dict[str, Any]] = []
    for item in records:
        if not isinstance(item, dict):
            continue
        try:
            timestamp_epoch = float(item.get("timestamp_epoch"))
        except (TypeError, ValueError):
            continue
        if timestamp_epoch < cutoff:
            continue
        entry_direction = str(item.get("entry_direction") or "BEKLE").upper()
        if entry_direction not in {"LONG", "SHORT", "BEKLE"}:
            entry_direction = "BEKLE"
        kept.append({
            "timestamp": str(item.get("timestamp") or "")[:64],
            "timestamp_epoch": timestamp_epoch,
            "symbol": str(item.get("symbol") or "")[:32],
            "confidence": float(item.get("confidence") or 0),
            "entry_direction": entry_direction,
            "1h_direction": str(item.get("1h_direction") or "BEKLE")[:16],
            "4h_direction": str(item.get("4h_direction") or "BEKLE")[:16],
            "mtf_mismatch": bool(item.get("mtf_mismatch")),
        })
    return kept[-MAX_MTF_HISTORY_RECORDS:]


def summarize_mtf_relaxation(records: Any, *, min_confidence: float = 80.0) -> dict[str, Any]:
    """Estimate which high-confidence strict MTF rejections pass an OR gate."""
    rows = prune_mtf_decision_history(records)
    high_confidence = [
        row for row in rows
        if row["entry_direction"] in {"LONG", "SHORT"} and row["confidence"] >= min_confidence
    ]
    strict_rejections = [row for row in high_confidence if row["mtf_mismatch"]]
    rescued = [
        row for row in strict_rejections
        if row["1h_direction"] == row["entry_direction"] or row["4h_direction"] == row["entry_direction"]
    ]
    return {
        "min_confidence": min_confidence,
        "high_confidence_signals": len(high_confidence),
        "strict_mtf_rejections": len(strict_rejections),
        "rescued_by_or_gate": len(rescued),
        "rescue_rate": round(len(rescued) / len(strict_rejections), 4) if strict_rejections else 0.0,
    }


class _ArmWatch(dict):
    """ARM süresi dolmadan sıfırlanırsa sıfırlayan kod yerini `arm_trace` alanına yazar (teşhis; davranış değişmez)."""

    def __setitem__(self, key: Any, value: Any) -> None:
        if key == "armed_until" and not value:
            try:
                before = float(self.get("armed_until") or 0)
            except (TypeError, ValueError):
                before = 0.0
            if before > time.time():
                import traceback
                frames = traceback.extract_stack(limit=5)[:-1]
                dict.__setitem__(self, "arm_trace", " < ".join(f"{frame.name}:{frame.lineno}" for frame in reversed(frames)))
        dict.__setitem__(self, key, value)


def initial_state() -> dict[str, Any]:
    default_policy = dict(DEFAULT_EXECUTION_POLICY)
    default_policy["min_confidence"] = configured_min_confidence()
    default_policy["mtf_allow_either_timeframe"] = configured_mtf_allow_either_timeframe()
    return _ArmWatch({
        "version": V25_VERSION,
        "policy": default_policy,
        "policy_ack_digest": None,
        "connected": False,
        "connection": {"last_checked": None, "last_error": None, "clock_offset_ms": None},
        "heartbeat": {"last_heartbeat": None, "last_heartbeat_epoch": 0.0, "last_successful_cycle": None, "last_successful_cycle_epoch": 0.0, "last_successful_order": None, "open_orders": 0, "open_positions": 0},
        "stream": {
            "status": "ANAHTAR BEKLİYOR",
            "transport": "REST UZLAŞTIRMA",
            "last_event": None,
            "last_error": None,
            "event_count": 0,
            "reconnect_count": 0,
        },
        "snapshot": None,
        "snapshot_session_id": None,
        "live_session_authorization": {"session_id": "", "user_id": "", "fingerprint": "", "trading_account_id": "", "policy_digest": "", "auth_version": None, "auth_expires_at_epoch": None},
        "events": [],
        "mtf_decision_history": [],
        "plans": {},
        "persistence_revision": 0,
        "intents": {},
        "armed_until": 0.0,
        "live_lock_reason": None,
        "account_rate_limit": None,
        "auto": {"enabled": False, "busy": False, "cycles": 0, "last_scan": None, "last_scan_stats": None, "confidence_rejection_history": [], "last_skip_reason": None, "last_cycle_stage": "idle", "last_decision": "Kullanıcı onayı bekleniyor.", "last_error": None, "session_until": 0.0},
            "auto_authorization": {"session_id": "", "user_id": "", "fingerprint": "", "expires_at_epoch": 0.0},
        "real_trading_locked": True,
        "live_auto_trade": False,
        "emergency": {"active": False, "triggered_at": None, "reason": None},
        # Consent persists only as a fingerprint-bound, expiring record. The
        # execution authority itself remains process-bound and is never restored.
        "web_consent": {"accepted_at": None, "expires_at_epoch": 0.0, "key_fingerprint": None, "user_id": "", "trading_account_id": "", "policy_digest": ""},
        "duplicate_blocks": 0,
        "protection_repairs": 0,
        "recovery_ready": False,
        "recovery_loaded": True,
        "recovery_error": None,
        "execution_state": "LOCKED",
        "reconciliation_required": False,
        "transient_reconciliation": None,
        "transient_market_data": None,
        # Order-submission failures are surfaced separately from connection
        # health so a rejected order never overwrites the connectivity diagnostic.
        "last_order_error": None,
        "monitoring_credentials_stale_since": None,
        "trade_review": None,
    })


def sanitized_state(payload: Any) -> dict[str, Any]:
    base = initial_state()
    if not isinstance(payload, dict):
        return base
    from . import original_v2_live
    original_settings = original_v2_live.preserve(payload)
    if original_settings is not None:
        base["original_v2_live"] = original_settings
    if isinstance(payload.get("live_notification_read_ids"), list):
        base["live_notification_read_ids"] = [
            value for value in payload["live_notification_read_ids"] if isinstance(value, str) and value.startswith("live:")
        ][-MAX_EVENTS:]
    try:
        base["persistence_revision"] = max(
            0,
            int(payload.get("persistence_revision") or 0),
        )
    except (TypeError, ValueError):
        base["persistence_revision"] = 0
    base["policy"] = sanitize_execution_policy(payload.get("policy"), preserve_empty_allowed_symbols=True)
    base["policy"]["mtf_allow_either_timeframe"] = configured_mtf_allow_either_timeframe()
    base["policy_ack_digest"] = payload.get("policy_ack_digest") if payload.get("policy_ack_digest") == policy_digest(base["policy"]) else None
    last_order_error = payload.get("last_order_error")
    if isinstance(last_order_error, dict) and last_order_error.get("created_at"):
        checks = []
        for item in last_order_error.get("checks", []):
            if not isinstance(item, dict) or type(item.get("passed")) is not bool:
                continue
            key = "".join(char for char in str(item.get("check") or "") if char.isalnum() or char == "_")[:64]
            if not key:
                continue
            checks.append({
                "check": key,
                "passed": item["passed"],
                "detail": sanitized_exception_message(str(item.get("detail") or ""))[:180],
            })
        base["last_order_error"] = {
            "message": sanitized_exception_message(str(last_order_error.get("message") or ""))[:240],
            "symbol": str(last_order_error.get("symbol") or "")[:32] or None,
            "created_at": str(last_order_error.get("created_at") or "")[:64],
            "failed_check": str(last_order_error.get("failed_check") or "")[:64] or None,
            "checks": checks[-40:],
        }
    authorization = payload.get("live_session_authorization")
    if isinstance(authorization, dict):
        base["live_session_authorization"] = {
            "session_id": str(authorization.get("session_id") or "")[:128],
            "user_id": str(authorization.get("user_id") or "")[:128],
            "fingerprint": str(authorization.get("fingerprint") or "")[:128],
            "trading_account_id": str(authorization.get("trading_account_id") or "")[:192],
            "policy_digest": str(authorization.get("policy_digest") or "")[:128],
            "auth_version": authorization.get("auth_version") if type(authorization.get("auth_version")) is int else None,
            "auth_expires_at_epoch": authorization.get("auth_expires_at_epoch") if isinstance(authorization.get("auth_expires_at_epoch"), (int, float)) else None,
        }
    consent = payload.get("web_consent")
    if isinstance(consent, dict):
        expires_at = float(consent.get("expires_at_epoch") or 0)
        fingerprint = str(consent.get("key_fingerprint") or "").strip()
        if expires_at + LIVE_CONSENT_GRACE_SECONDS > time.time() and fingerprint:
            base["web_consent"] = {
                "accepted_at": str(consent.get("accepted_at") or "")[:64] or None,
                "expires_at_epoch": expires_at,
                "key_fingerprint": fingerprint[:128],
            }
            for key, limit in (("user_id", 128), ("trading_account_id", 192), ("policy_digest", 128)):
                if key in consent:
                    base["web_consent"][key] = str(consent.get(key) or "")[:limit]
    if payload.get("manual_hedge") is True:
        base["manual_hedge"] = True
    for key in ("events", "plans", "intents", "duplicate_blocks", "protection_repairs"):
        if key in payload and isinstance(payload[key], type(base[key])):
            base[key] = payload[key]
    if isinstance(payload.get("trade_review"), dict):
        base["trade_review"] = {
            "review_key": str(payload["trade_review"].get("review_key") or "")[:256],
            "path": str(payload["trade_review"].get("path") or "")[:512],
            "generated_at": str(payload["trade_review"].get("generated_at") or "")[:64],
            "symbols": [str(item)[:32] for item in payload["trade_review"].get("symbols", []) if item],
        }
    base["mtf_decision_history"] = prune_mtf_decision_history(payload.get("mtf_decision_history"))
    if isinstance(payload.get("emergency"), dict):
        base["emergency"] = {
            "active": bool(payload["emergency"].get("active")),
            "triggered_at": payload["emergency"].get("triggered_at"),
            "reason": str(payload["emergency"].get("reason") or "")[:240] or None,
        }
    if payload.get("execution_state") in {"LOCKED", "UNKNOWN"}:
        base["execution_state"] = payload["execution_state"]
    base["reconciliation_required"] = bool(payload.get("reconciliation_required"))
    transient = payload.get("transient_reconciliation")
    if isinstance(transient, dict):
        base["transient_reconciliation"] = {
            "failed_at_epoch": float(transient.get("failed_at_epoch") or 0),
            "auto_session_was_active": bool(transient.get("auto_session_was_active")),
            "auto_session_until": float(transient.get("auto_session_until") or 0),
        }
    base["events"] = base["events"][:MAX_EVENTS]
    if len(base["plans"]) > MAX_PLANS:
        rows = sorted(base["plans"].items(), key=lambda item: item[1].get("created_at", ""), reverse=True)[:MAX_PLANS]
        base["plans"] = dict(rows)
    if len(base["intents"]) > 1_000:
        rows = sorted(base["intents"].items(), key=lambda item: item[1].get("created_at", ""), reverse=True)[:1_000]
        base["intents"] = dict(rows)
    for plan in base["plans"].values():
        if not isinstance(plan, dict):
            continue
        plan.setdefault("provenance_state", "NO_PROVENANCE")
        if plan.get("provenance_state") not in PROVENANCE_STATES:
            plan["provenance_state"] = "BROKEN"
        plan.setdefault("protection_state", "UNKNOWN")
        if plan.get("protection_state") not in PROTECTION_STATES:
            plan["protection_state"] = "UNKNOWN"
        plan.setdefault("protection_status", plan["protection_state"])
        if plan.get("protection_status") not in PROTECTION_STATES:
            plan["protection_status"] = plan["protection_state"]
        plan.setdefault("protection_match_confidence", "NONE")
        plan.setdefault("protection_match_reason", "NOT_RECONCILED")
        if plan.get("source") == "external_adoption":
            plan.setdefault("provenance_kind", "ADOPTED_EXTERNAL")
            plan.setdefault("mutation_policy", "READ_ONLY_EXTERNAL")
            plan.setdefault("persistence_status", "PERSISTED")
            plan.setdefault("persistence_retry_count", 0)
            plan.setdefault("persistence_next_retry_at", None)
            plan.setdefault("persistence_last_error", None)
            plan.setdefault("persistence_retry_exhausted", False)
            try:
                plan["persistence_retry_count"] = max(0, int(plan.get("persistence_retry_count") or 0))
            except (TypeError, ValueError):
                plan["persistence_retry_count"] = 0
            if plan.get("persistence_next_retry_at") is not None:
                try:
                    plan["persistence_next_retry_at"] = max(0.0, float(plan["persistence_next_retry_at"]))
                except (TypeError, ValueError):
                    plan["persistence_next_retry_at"] = None
            plan["persistence_retry_exhausted"] = bool(plan.get("persistence_retry_exhausted"))
            if not isinstance(plan.get("adoption_snapshot"), dict):
                plan["adoption_snapshot"] = {}
    # Entry authority never survives a process restart.
    if payload.get("armed_until") or payload.get("live_auto_trade") or (payload.get("auto") or {}).get("enabled"):
        record_live_lock_reason(base, "SERVER_RESTART")
    base["auto"]["last_decision"] = "Güvenli yeniden başlatma: canlı otomasyon yeniden onay bekliyor."
    base["real_trading_locked"] = True
    base["live_auto_trade"] = False
    base["execution_state"] = "UNKNOWN" if base["reconciliation_required"] else "LOCKED"
    base["auto"].update({"enabled": False, "session_until": 0.0, "busy": False})
    return base


def load_state() -> dict[str, Any]:
    for path in (STATE_PATH, BACKUP_PATH):
        try:
            return sanitized_state(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, ValueError, TypeError, json.JSONDecodeError):
            continue
    return initial_state()


def _advance_persistence_revision(state: dict[str, Any]) -> int:
    revision = int(state.get("persistence_revision") or 0) + 1
    state["persistence_revision"] = revision
    return revision


def _persist_state_file(payload: dict[str, Any]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    body = json.dumps(payload, ensure_ascii=False, indent=2)
    temporary = STATE_PATH.with_suffix(".tmp")
    temporary.write_text(body, encoding="utf-8")
    if STATE_PATH.exists():
        try:
            BACKUP_PATH.write_bytes(STATE_PATH.read_bytes())
        except OSError:
            pass
    temporary.replace(STATE_PATH)


def snapshot_key(state: dict[str, Any] | None) -> str | None:
    """Row key for this state. None means the state must not be written (no owner)."""
    from . import live_registry
    if isinstance(state, dict) and "_live_user_id" in state:
        user_id = str(state.get("_live_user_id") or "")
        return live_registry.snapshot_key_for(user_id) if user_id else None
    return V25_SNAPSHOT_KEY


def persist_state(state: dict[str, Any]) -> None:
    _advance_persistence_revision(state)
    key = snapshot_key(state)
    if key is None:
        return
    application = state.get("_app")
    pool = getattr(getattr(application, "state", None), "db_pool", None)
    if application is not None and pool is not None:
        tasks = getattr(application.state, "_v25_persistence_tasks", None)
        if not isinstance(tasks, set):
            tasks = set()
            application.state._v25_persistence_tasks = tasks
        payload = sanitized_state(state)
        # Her olayda ayrı yazma görevi, aynı satıra onlarca eşzamanlı UPSERT'ü sıraya dizip havuzu dolduruyordu.
        # Anahtar başına tek yazma çalışır, araya gelenlerin yalnız en yenisi yazılır (DB zaten en yüksek
        # persistence_revision'ı kabul ediyor; bu yüzden anlam değişmez).
        from . import snapshot_coalesce

        def write_failed(error: BaseException) -> None:
            logger.warning("V25_STATE_PERSIST_FAILED error=%s", type(error).__name__)

        task = snapshot_coalesce.queue(application, "v25_live", key, payload, _persist_state_snapshot_keyed, write_failed)
        tasks.add(task)
        task.add_done_callback(tasks.discard)
        return
    if os.getenv("DATABASE_URL", "").strip():
        state["recovery_ready"] = False
        state["recovery_error"] = "PostgreSQL persistence unavailable."
        state["armed_until"] = 0.0
        state["real_trading_locked"] = True
        state["live_auto_trade"] = False
        state["auto"].update({"enabled": False, "session_until": 0.0})
        state["execution_state"] = "LOCKED"
        return
    _persist_state_file(sanitized_state(state))


async def persist_state_awaited(state: dict[str, Any]) -> PersistenceWriteResult:
    _advance_persistence_revision(state)
    key = snapshot_key(state)
    if key is None:
        return "SKIPPED"
    application = state.get("_app")
    pool = getattr(getattr(application, "state", None), "db_pool", None)
    payload = sanitized_state(state)
    if application is not None and pool is not None:
        metadata = {"submitted_revision": payload.get("persistence_revision"), "checked_at": now_iso()}
        try:
            result = await _persist_state_snapshot(application, payload, key)
        except Exception as exc:
            code = getattr(exc, "sqlstate", None)
            metadata["result"] = "TABLE_MISSING" if code == "42P01" else "DATABASE_ERROR"
            application.state.v25_last_awaited_persistence_write = metadata
            raise
        metadata["result"] = result
        application.state.v25_last_awaited_persistence_write = metadata
        return result
    if os.getenv("DATABASE_URL", "").strip():
        raise RuntimeError("PostgreSQL persistence unavailable.")
    _persist_state_file(payload)
    return "UPDATED"


V25_SNAPSHOT_KEY = "v25_live:state"
_V25_SNAPSHOT_INSERT_SQL = """
    INSERT INTO application_state_snapshots (state_key, updated_at, payload)
"""
_V25_SNAPSHOT_UPSERT_SQL = """
    ON CONFLICT (state_key) DO UPDATE
    SET updated_at = NOW(), payload = EXCLUDED.payload
    WHERE COALESCE(
        NULLIF(EXCLUDED.payload->>'persistence_revision', '')::bigint,
        0
    ) >= COALESCE(
        NULLIF(application_state_snapshots.payload->>'persistence_revision', '')::bigint,
        0
    )
    AND COALESCE(
        NULLIF(EXCLUDED.payload#>>'{original_v2_live,risk_revision}', '')::bigint,
        0
    ) >= COALESCE(
        NULLIF(application_state_snapshots.payload#>>'{original_v2_live,risk_revision}', '')::bigint,
        0
    )
"""
_V25_SNAPSHOT_RETURNING_SQL = " RETURNING CASE WHEN xmax = 0 THEN 'INSERTED' ELSE 'UPDATED' END AS write_status"
V25_SNAPSHOT_UPSERT_SQL = (
    _V25_SNAPSHOT_INSERT_SQL + " VALUES ($1, NOW(), $2::jsonb)"
    + _V25_SNAPSHOT_UPSERT_SQL + _V25_SNAPSHOT_RETURNING_SQL
)
V25_RISK_SNAPSHOT_UPSERT_SQL = _V25_SNAPSHOT_INSERT_SQL + """
    SELECT $1, NOW(), $2::jsonb
    WHERE $3::bigint = 0 OR EXISTS (
        SELECT 1 FROM application_state_snapshots
        WHERE state_key = $1 AND COALESCE(
            NULLIF(payload#>>'{original_v2_live,risk_revision}', '')::bigint, 0
        ) = $3
    )
""" + _V25_SNAPSHOT_UPSERT_SQL + """
    AND COALESCE(
        NULLIF(application_state_snapshots.payload#>>'{original_v2_live,risk_revision}', '')::bigint,
        0
    ) = $3
""" + _V25_SNAPSHOT_RETURNING_SQL

_SENSITIVE_EXCEPTION_VALUE = re.compile(
    r"(?i)(\b(?:api[_-]?key|secret(?:[_-]?key)?|authorization|token|signature|password|credential(?:s)?)\b\s*[:=]\s*)([^\s,;}\]]+)"
)


def sanitized_exception_message(exc: BaseException | str) -> str:
    message = str(exc)[:240]
    return _SENSITIVE_EXCEPTION_VALUE.sub(r"\1[REDACTED]", message)[:240]


def latest_reconciliation_diagnostic(state: dict[str, Any]) -> dict[str, Any] | None:
    events = state.get("events") if isinstance(state.get("events"), list) else []
    for event in events:
        if not isinstance(event, dict):
            continue
        if event.get("kind") == "RECONCILIATION_DIAGNOSTIC_CLEARED":
            return None
        if event.get("kind") not in {"RECONCILIATION_FAILURE_DIAGNOSTIC", "LIVE_ORDER_EXCEPTION_DIAGNOSTIC"}:
            continue
        return {
            "exception_type": str(event.get("exception_type") or "")[:120],
            "exception_message": sanitized_exception_message(str(event.get("exception_message") or "")),
            "reconciliation_stage": str(event.get("reconciliation_stage") or "")[:120],
            "source": str(event.get("source") or "")[:160],
            "function": str(event.get("function") or "")[:160],
            "line": int(event.get("line") or 0),
            "request_method": str(event.get("request_method") or "")[:8] or None,
            "request_path": str(event.get("request_path") or "")[:80] or None,
            "timestamp": event.get("created_at"),
        }
    return None


def clear_resolved_credential_diagnostic(state: dict[str, Any]) -> bool:
    diagnostic = latest_reconciliation_diagnostic(state)
    if not (
        diagnostic
        and diagnostic.get("reconciliation_stage") == "automatic_cycle"
        and "Canlı API bağlantısı aktif değil." in diagnostic.get("exception_message", "")
    ):
        return False
    add_event(
        state,
        "RECONCILIATION_DIAGNOSTIC_CLEARED",
        "Başarılı Binance hesap uzlaştırması önceki bağlantı hatasını çözdü.",
        resolved_diagnostic_timestamp=diagnostic.get("timestamp"),
    )
    return True


async def _persist_state_snapshot(
    application: Any,
    payload: dict[str, Any],
    key: str = V25_SNAPSHOT_KEY,
) -> PersistenceWriteResult:
    pool = getattr(application.state, "db_pool", None)
    if pool is None:
        return "SKIPPED"
    row = await pool.fetchrow(
        V25_SNAPSHOT_UPSERT_SQL,
        key,
        json.dumps(payload, ensure_ascii=False),
    )
    if row is None:
        application.state.v25_last_persistence_write = {"result": "SKIPPED", "submitted_revision": payload.get("persistence_revision"), "checked_at": now_iso()}
        return "SKIPPED"
    write_status = str(row["write_status"])
    if write_status not in {"INSERTED", "UPDATED"}:
        raise RuntimeError(f"Unexpected persistence write status: {write_status}")
    application.state.v25_last_persistence_write = {"result": write_status, "submitted_revision": payload.get("persistence_revision"), "checked_at": now_iso()}
    return write_status


async def _persist_state_snapshot_keyed(application: Any, key: str, payload: dict[str, Any]) -> None:
    await _persist_state_snapshot(application, payload, key)


def _member_state_has_activity(state: dict[str, Any]) -> bool:
    authorization = state.get("live_session_authorization") or {}
    return bool(authorization.get("user_id") or state.get("plans") or (state.get("auto") or {}).get("enabled"))


def _member_has_active_live_grid(application: Any, user_id: str) -> bool:
    """Bitmemiş canlı grid'i olan üyenin motoru açılışta başlamalı (grid kurtarması onun içinde çalışır)."""
    try:
        from . import dca_live, grid_live
        return bool(grid_live.runner_for(application).occupying_rows(user_id) or dca_live.runner_for(application).occupying_rows(user_id))
    except Exception:  # noqa: BLE001 - defter okunamazsa güvenli taraf: motoru başlat
        logger.warning("GRID_ACTIVITY_READ_FAILED")
        return True


async def restore_member_states(application: Any, registry: Any) -> bool:
    """Multi-user LIVE: load every member's own snapshot (and move the old shared one to its owner)."""
    from . import live_registry
    pool = getattr(application.state, "db_pool", None)
    system = registry.system
    if pool is None:
        return False
    try:
        rows = await pool.fetch(
            "SELECT state_key, payload FROM application_state_snapshots WHERE state_key LIKE $1",
            live_registry.SNAPSHOT_PREFIX + "%",
        )
        restored: set[str] = set()

        def load(payload: Any) -> dict[str, Any]:
            if isinstance(payload, str):
                payload = json.loads(payload)
            if not isinstance(payload, dict):
                raise ValueError("Invalid PostgreSQL recovery payload.")
            revision = payload.get("persistence_revision", 0)
            if type(revision) not in (int, str) or not 0 <= int(revision) <= 9_223_372_036_854_775_807:
                raise ValueError("Invalid PostgreSQL recovery revision.")
            return sanitized_state(payload)

        for row in rows:
            user_id = str(row["state_key"])[len(live_registry.SNAPSHOT_PREFIX):]
            if not user_id:
                continue
            state = registry.state_for(user_id)
            try:
                state.update(load(row["payload"]))
            except Exception:
                state["recovery_loaded"] = False
                state["recovery_error"] = "PostgreSQL recovery failed."
                continue
            state.update(_app=application, recovery_loaded=True, recovery_ready=False, recovery_error=None)
            restored.add(user_id)
        legacy = await pool.fetchrow("SELECT payload FROM application_state_snapshots WHERE state_key = $1", V25_SNAPSHOT_KEY)
        if legacy is not None:
            legacy_state = load(legacy["payload"])
            owner = str((legacy_state.get("live_session_authorization") or {}).get("user_id")
                        or (legacy_state.get("web_consent") or {}).get("user_id") or "")
            if owner and owner not in restored:
                state = registry.state_for(owner)
                state.update(legacy_state)
                state.update(_app=application, recovery_loaded=True, recovery_ready=False, recovery_error=None)
                restored.add(owner)
                persist_state(state)  # from now on the owner's own row is used
        system.update(_app=application, recovery_loaded=True, recovery_ready=False, recovery_error=None)
        for user_id in restored:
            if _member_state_has_activity(registry.state_for(user_id)) or _member_has_active_live_grid(application, user_id):
                registry.ensure_engine(user_id)
        return True
    except Exception:
        system.update(recovery_loaded=False, recovery_ready=False, recovery_error="PostgreSQL recovery failed.")
        return False


async def restore_v25_state(application: Any) -> bool:
    from . import live_registry
    registry = live_registry.registry_of(application)
    if registry is not None:
        return await restore_member_states(application, registry)
    state = application.state.v25_execution
    pool = getattr(application.state, "db_pool", None)
    if pool is None:
        return False
    try:
        row = await pool.fetchrow("SELECT payload FROM application_state_snapshots WHERE state_key = $1", V25_SNAPSHOT_KEY)
        if row is not None:
            payload = row["payload"]
            if isinstance(payload, str):
                payload = json.loads(payload)
            if not isinstance(payload, dict):
                raise ValueError("Invalid PostgreSQL recovery payload.")
            revision = payload.get("persistence_revision", 0)
            if type(revision) not in (int, str) or not 0 <= int(revision) <= 9_223_372_036_854_775_807:
                raise ValueError("Invalid PostgreSQL recovery revision.")
            restored = sanitized_state(payload)
            state.update(restored)
        state["_app"] = application
        state["recovery_loaded"] = True
        state["recovery_ready"] = False
        state["recovery_error"] = None
        return True
    except Exception:
        state["recovery_loaded"] = False
        state["recovery_ready"] = False
        state["recovery_error"] = "PostgreSQL recovery failed."
        return False


def add_event(state: dict[str, Any], kind: str, message: str, **extra: Any) -> dict[str, Any]:
    from .live_notifications import KINDS
    if kind in KINDS:
        owner_id = ((state.get("live_session_authorization") or {}).get("user_id")
                    or (state.get("auto_authorization") or {}).get("user_id"))
        if owner_id:
            extra.setdefault("recipient_user_id", owner_id)
    row = {"id": uuid.uuid4().hex, "kind": kind, "message": message[:400], "created_at": now_iso(), **extra}
    state.setdefault("events", []).insert(0, row)
    del state["events"][MAX_EVENTS:]
    try:
        from .web_push import queue_event_push
        queue_event_push(state, row)  # best effort; must never affect execution
    except Exception:
        pass
    return row


def live_credentials_status(request: Request | None = None) -> tuple[str, str, str | None]:
    if request is None:
        return "", "", None
    api_key, secret_key = session_credentials_for_request(request, "LIVE", active_only=True)
    fingerprint = credential_fingerprint(api_key)
    return api_key, secret_key, fingerprint if len(secret_key) >= 10 else None


def usable_live_credentials(credentials: tuple[str, str] | None) -> bool:
    return bool(
        credentials
        and len(credentials) == 2
        and all(isinstance(value, str) and len(value) >= 10 for value in credentials)
    )


def normalize_consent_fingerprint(value: str | None) -> str:
    return str(value or "").strip().upper().removeprefix("SHA256:")


AUTHORIZATION_REASONS = {
    "NONE", "EXPIRED", "USER_CHANGED", "TRADING_ACCOUNT_CHANGED",
    "CREDENTIAL_CHANGED", "POLICY_CHANGED", "SESSION_CHANGED", "RECOVERY_REQUIRED",
    "RECONCILIATION_REQUIRED", "EMERGENCY_BLOCKED",
}


def current_user_id(request: Request | None) -> str:
    if request is None:
        return ""
    request_state = getattr(request, "state", None)
    member = getattr(request_state, "member", None)
    if member:
        return str(member.get("id") or "")
    if bool(getattr(request_state, "web_owner_authenticated", False)):
        return "WEB_OWNER"
    return ""


def live_owner_binding(request: Request) -> str:
    user_id = current_user_id(request)
    if not user_id:
        raise HTTPException(401, "Oturum gerekli")
    return f"owner:{user_id}"


def current_trading_account_id(state: dict[str, Any], request: Request | None, fingerprint: str | None) -> str:
    snapshot = state.get("snapshot") if isinstance(state.get("snapshot"), dict) else {}
    account_id = str(snapshot.get("account_identity") or "").strip()
    if account_id:
        return f"BINANCE:LIVE:{account_id[:160]}"
    if request is not None:
        identity = session_account_identity(request, "LIVE", fingerprint or "")
        if identity:
            return identity
    normalized = normalize_consent_fingerprint(fingerprint)
    return f"BINANCE:LIVE:FINGERPRINT:{normalized[:64]}" if normalized else ""


def read_owned_account_state(state: dict[str, Any], user_id: str, session_binding: str) -> dict[str, Any] | None:
    """Read a shared snapshot only for its authenticated account owner."""
    authorization = state.get("live_session_authorization") or {}
    if not (
        session_binding and user_id
        and authorization.get("user_id") == user_id
        and session_binding == f"owner:{user_id}"
        and state.get("snapshot_session_id") == authorization.get("session_id")
        and isinstance(state.get("snapshot"), dict)
        and isinstance(state["snapshot"].get("positions"), list)
        and all(isinstance(row, dict) for row in state["snapshot"]["positions"])
        and isinstance(state.get("connection"), dict)
        and isinstance(state.get("plans"), dict)
        and all(isinstance(row, dict) for row in state["plans"].values())
    ):
        return None
    from copy import deepcopy

    return deepcopy({
        key: state.get(key)
        for key in ("snapshot", "connection", "connected", "recovery_ready", "recovery_error", "reconciliation_required", "plans")
    })


def update_account_snapshot(state: dict[str, Any], snapshot: dict[str, Any], *, session_binding: str | None = None) -> None:
    state["snapshot"] = snapshot
    if session_binding is not None:
        state["snapshot_session_id"] = session_binding


def consent_status(
    state: dict[str, Any] | None = None,
    request: Request | None = None,
    credentials: tuple[str, str] | None = None,
) -> dict[str, Any]:
    if credentials is None:
        api_key, secret_key, fingerprint = live_credentials_status(request)
        credentials = (api_key, secret_key)
    else:
        api_key, secret_key = credentials
        fingerprint = credential_fingerprint(api_key) if len(secret_key) >= 10 else None
    local_payload = load_live_consent()
    web_payload = state.get("web_consent", {}) if isinstance(state, dict) else {}
    candidates = [payload for payload in (web_payload, local_payload) if isinstance(payload, dict)]
    authorization = state.get("live_session_authorization") if isinstance(state, dict) and isinstance(state.get("live_session_authorization"), dict) else {}
    if not authorization.get("user_id") and isinstance(state, dict) and isinstance(state.get("auto_authorization"), dict):
        authorization = state["auto_authorization"]
    if not authorization.get("user_id") and isinstance(state, dict) and isinstance(state.get("web_consent"), dict):
        authorization = state["web_consent"]
    current_user = current_user_id(request) or str(authorization.get("user_id") or "")
    current_session = live_owner_binding(request) if request is not None else f"owner:{current_user}" if current_user else ""
    current_account = str(authorization.get("trading_account_id") or "") if request is None else current_trading_account_id(state or {}, request, fingerprint)
    if not current_account:
        current_account = current_trading_account_id(state or {}, request, fingerprint)
    current_policy = policy_digest(state["policy"]) if isinstance(state, dict) else ""
    matching = [candidate for candidate in candidates if float(candidate.get("expires_at_epoch") or 0) > 0]
    now = time.time()
    payload = next((candidate for candidate in matching if float(candidate.get("expires_at_epoch") or 0) > 0), None)
    if payload is None:
        payload = {}
    expires = float(payload.get("expires_at_epoch") or 0)
    grace_until = expires + LIVE_CONSENT_GRACE_SECONDS if expires else 0.0
    scope_match = bool(
        payload
        and current_user
        and current_session == f"owner:{current_user}"
        and str(payload.get("user_id") or "") == current_user
        and str(payload.get("trading_account_id") or "") == current_account
        and normalize_consent_fingerprint(payload.get("key_fingerprint")) == normalize_consent_fingerprint(fingerprint)
        and str(payload.get("policy_digest") or "") == current_policy
    )
    if not payload:
        reason = "EXPIRED"
    elif str(payload.get("user_id") or "") != current_user:
        reason = "USER_CHANGED"
    elif not current_session or current_session != f"owner:{current_user}":
        reason = "USER_CHANGED"
    elif str(payload.get("trading_account_id") or "") != current_account:
        reason = "TRADING_ACCOUNT_CHANGED"
    elif normalize_consent_fingerprint(payload.get("key_fingerprint")) != normalize_consent_fingerprint(fingerprint):
        reason = "CREDENTIAL_CHANGED"
    elif str(payload.get("policy_digest") or "") != current_policy:
        reason = "POLICY_CHANGED"
    elif expires <= now:
        reason = "EXPIRED"
    elif bool(state and state.get("reconciliation_required")):
        reason = "RECONCILIATION_REQUIRED"
    elif bool(state and state.get("emergency", {}).get("active")):
        reason = "EMERGENCY_BLOCKED"
    elif state and (not state.get("recovery_ready") or state.get("execution_state") == "UNKNOWN"):
        reason = "RECOVERY_REQUIRED"
    else:
        reason = "NONE"
    active = bool(api_key and fingerprint and scope_match and expires > now and reason == "NONE")
    grace_active = bool(not active and api_key and fingerprint and expires <= now < grace_until)
    # held: 24 saatlik izin kendi başına geçerli (kapsam eşleşiyor, süresi dolmadı). Kurtarma / uzlaştırma / acil durum gibi sistem engelleri
    # `active`i düşürür ama izni bitirmez; ekran bunu ayırt edebilsin diye ayrıca bildirilir (yeniden "izin ver" gerekmez).
    held = bool(api_key and fingerprint and scope_match and expires > now)
    return {
        "active": active,
        "held": held,
        "held_expires_at": datetime.fromtimestamp(expires, timezone.utc).isoformat() if held else None,
        "accepted_at": payload.get("accepted_at") if active or grace_active else None,
        "expires_at": datetime.fromtimestamp(expires, timezone.utc).isoformat() if active or grace_active else None,
        "grace_active": grace_active,
        "grace_until": datetime.fromtimestamp(grace_until, timezone.utc).isoformat() if grace_active else None,
        "reauthorization_required": not active,
        "fingerprint": fingerprint,
        "scope_match": scope_match,
        "reason": reason if reason in AUTHORIZATION_REASONS else "EXPIRED",
        "storage": "SUNUCU_KALICI" if payload is web_payload and (active or grace_active) else "WINDOWS_DPAPI" if active or grace_active else "YOK",
    }


CONSENT_WARN_STAGES = ((1800.0, "30 dakika"), (300.0, "5 dakika"))


def consent_still_valid(state: dict[str, Any], request: Request | None) -> bool:
    """İzin şu an etkin ve bitmesine yenileme penceresinden (30 dk) fazla var mı? Öyleyse yeniden verilmez (ARM sıfırlanmaz)."""
    remaining = float((state.get("web_consent") or {}).get("expires_at_epoch") or 0) - time.time()
    return bool(consent_status(state, request).get("active") and remaining > CONSENT_RENEW_WINDOW_SECONDS)


def check_consent_expiry(state: dict[str, Any]) -> None:
    """Canlı izin bitmeden 30 ve 5 dakika kala bir kez uyarı olayı (push dahil) yazar. İzin yenilenince sayaç sıfırlanır."""
    consent = state.get("web_consent") or {}
    expires = float(consent.get("expires_at_epoch") or 0)
    now = time.time()
    if expires <= now:
        return
    seen = state.setdefault("consent_warned", {})
    if seen.get("expires") != expires:
        seen.clear()
        seen["expires"] = expires
    left = expires - now
    for seconds, label in sorted(CONSENT_WARN_STAGES):      # kısa aşama önce: süre 5 dakikanın altındaysa yalnız "5 dakika" uyarısı gider
        key = f"s{int(seconds)}"
        if left <= seconds and not seen.get(key):
            seen[key] = True
            # daha kısa aşama atlandıysa uzun olanı da işaretle (tek bildirim)
            for other, _ in CONSENT_WARN_STAGES:
                if other >= seconds:
                    seen[f"s{int(other)}"] = True
            add_event(state, "LIVE_CONSENT_EXPIRING", f"Canlı risk izni {label} içinde bitecek. Canlı İşlem ekranından \"İzni yenile\" ile uzat.",
                      actor=str(consent.get("user_id") or ""))
            persist_state(state)
            break


def consent_grace_expired(state: dict[str, Any]) -> bool:
    expires = float((state.get("web_consent") or {}).get("expires_at_epoch") or 0)
    return bool(expires and time.time() >= expires + LIVE_CONSENT_GRACE_SECONDS)


def authenticated_live_expiry(request: Request) -> float | None:
    """Capture expiry only from the original signed USER token, never refreshed DB metadata."""
    from .commercial_core import verify_token
    from .server_cookie import request_session_token

    runtime = getattr(request.app.state, "v22_commercial", {})
    user = getattr(request.state, "member", {}) or {}
    try:
        token = getattr(request.state, "v22_authoritative_token", None) or request_session_token(request)
        payload = verify_token(token, runtime["secret"], expected_kind="USER")
        if payload["sub"] != str(user.get("id") or "") or payload.get("ver") != user.get("auth_version"):
            return None
        return float(payload["exp"])
    except (ValueError, KeyError, TypeError, OverflowError):
        return None


def guard_execution_ownership(
    request: Request, *, claim: bool = False, allow_key_rotation: bool = False,
) -> None:
    """The shared LIVE controller has one authenticated account owner, not an admin override."""
    user_id = current_user_id(request)
    sid = session_id(request)
    if not user_id or not sid:
        raise HTTPException(401, "Oturum gerekli")
    if claim:
        from . import live_registry
        registry = live_registry.registry_of(request.app)
        if registry is not None:
            registry.ensure_engine(user_id)
    state = request.app.state.v25_execution
    authorization = state.get("live_session_authorization") or {}
    owner_id = str(authorization.get("user_id") or "")
    if owner_id or authorization.get("fingerprint") or authorization.get("trading_account_id"):
        if owner_id != user_id:
            raise HTTPException(403, "LIVE kontrolü başka bir kullanıcıya ait.")
        api_key, _, fingerprint = live_credentials_status(request)
        if api_key and authorization.get("fingerprint"):
            fingerprint_matches = (
                normalize_consent_fingerprint(fingerprint)
                == normalize_consent_fingerprint(authorization["fingerprint"])
            )
            if not fingerprint_matches and not allow_key_rotation:
                raise HTTPException(403, "LIVE kontrolü farklı bir API anahtarına ait.")
            account = session_account_identity(request, "LIVE", fingerprint or "")
            if authorization.get("trading_account_id") and account != authorization["trading_account_id"]:
                raise HTTPException(403, "LIVE kontrolü farklı bir işlem hesabına ait.")
        return
    # Unattributed recovered trading evidence must never be adopted by the next caller.
    if (
        state.get("connected") or state.get("snapshot") or state.get("plans")
        or state.get("auto", {}).get("enabled") or state.get("live_auto_trade")
        or float(state.get("armed_until") or 0) > 0
        or (state.get("auto_authorization") or {}).get("user_id")
        or (state.get("web_consent") or {}).get("user_id")
    ):
        raise HTTPException(403, "LIVE sahiplik kanıtı eksik; yeni oturuma devredilemez.")
    if claim:
        # Reserve before any await so concurrent starts cannot replace the owner.
        state["live_session_authorization"] = {
            "user_id": user_id, "session_id": f"owner:{user_id}", "fingerprint": "",
            "trading_account_id": "", "policy_digest": policy_digest(state["policy"]),
            "auth_version": getattr(request.state, "member", {}).get("auth_version"),
            "auth_expires_at_epoch": None,
        }


def execution_owner(request: Request) -> dict[str, Any]:
    """Use the same owner identity as the exchange session vault."""
    allow_key_rotation = getattr(getattr(request, "url", None), "path", "") == "/api/v25/session/recover"
    member = getattr(request.state, "member", None)
    if member and bool(getattr(request.state, "web_owner_authenticated", False)):
        guard_execution_ownership(request, claim=request.method != "GET", allow_key_rotation=allow_key_rotation)
        return {"id": str(member.get("id") or ""), "role": "OWNER", "auth_version": member.get("auth_version")}
    if member and member.get("role") == "OWNER":
        guard_execution_ownership(request, claim=request.method != "GET", allow_key_rotation=allow_key_rotation)
        return member
    user = authenticated_user(request)
    if user.get("role") != "OWNER":
        if live_registry_enabled() and not live_access.role_ok(user.get("role")):
            raise HTTPException(403, "LIVE işlem yalnız müşteri hesapları içindir.")
        subscription = subscription_for_request(request, user)
        safety_action = subscription.get("mode") == "FREE_TRIAL" and request.url.path in {
            "/api/v25/auto/stop", "/api/v25/disarm", "/api/v25/emergency", "/api/v25/position/close",
            "/api/v25/recovery/check", "/api/v25/consent/revoke",
            "/api/v25/farmer/stop-bot", "/api/v25/farmer/emergency-close",
        }
        if not subscription.get("master_trade_access") and request.method != "GET" and not safety_action:
            raise HTTPException(403, "Master Trade aboneliğiniz bu özelliğe erişim vermiyor")
        if request.method != "GET" and request.url.path in {
            "/api/v25/order", "/api/v25/order/test", "/api/v25/auto/start", "/api/v25/arm",
            "/api/v25/grid/live/start", "/api/v25/grid/live/resume", "/api/v25/dca/live/start", "/api/v25/dca/live/resume",
            "/api/v25/adopt-external-position", "/api/v25/farmer/start", "/api/v25/farmer/settings",
        } and not live_access.entitled(subscription):
            from .free_trial import LIVE_MESSAGE
            if live_access.trial_manual(subscription):
                if request.url.path not in {"/api/v25/order", "/api/v25/order/test", "/api/v25/arm"}:
                    raise HTTPException(403, live_access.TRIAL_AUTOMATION_MESSAGE)
            else:
                raise HTTPException(403, LIVE_MESSAGE)
        if subscription.get("plan") == "SMART_TRADE" and request.url.path == "/api/v25/auto/start":
            from .premium_access import AUTOMATION_LOCKED_MESSAGE
            raise HTTPException(403, AUTOMATION_LOCKED_MESSAGE)
    guard_execution_ownership(request, claim=request.method != "GET", allow_key_rotation=allow_key_rotation)
    return user


def is_armed(state: dict[str, Any]) -> bool:
    active = float(state.get("armed_until") or 0) > time.time()
    if not active:
        if float(state.get("armed_until") or 0) > 0:
            record_live_lock_reason(state, "ARM_EXPIRED")
        state["armed_until"] = 0.0
        if not auto_session_is_active(state):
            state["real_trading_locked"] = True
    return active


def live_lock_detail(state: dict[str, Any]) -> str:
    """Emir yolda iken kilidin neden kapandığını hata metnine yazar; "kilit kapandı" tek başına teşhis koydurmaz."""
    parts: list[str] = []
    reason = state.get("live_lock_reason") if isinstance(state.get("live_lock_reason"), dict) else {}
    if reason.get("message"):
        parts.append(f"{reason.get('code')}: {reason['message']}")
    emergency = state.get("emergency") if isinstance(state.get("emergency"), dict) else {}
    if emergency.get("active"):
        parts.append(f"acil durdurma: {emergency.get('reason') or '—'}")
    if state.get("execution_state") in {"UNKNOWN", "LOCKED"}:
        parts.append(f"yürütme: {state.get('execution_state')}")
    if state.get("reconciliation_required"):
        parts.append("uzlaştırma gerekli")
    bad = sorted({f"{plan.get('symbol')} {plan.get('status')}" for plan in (state.get("plans") or {}).values()
                  if isinstance(plan, dict) and (plan.get("provenance_state") == "BROKEN" or plan.get("status") == "YÖN UYUŞMAZLIĞI")})
    if bad:
        parts.append("sorunlu plan: " + ", ".join(bad[:3]))
    remaining = float(state.get("armed_until") or 0) - time.time()
    parts.append(f"ARM kalan: {int(remaining)} sn" if remaining > 0 else "ARM süresi yok")
    parts.append(f"gerçek işlem kilidi: {state.get('real_trading_locked')}")
    if state.get("arm_trace"):
        parts.append(f"ARM'ı sıfırlayan: {state['arm_trace']}")
    parts.append(f"otomasyon: {bool((state.get('auto') or {}).get('enabled'))}")
    recent = [f"{item.get('kind')}@{str(item.get('created_at'))[11:19]}" for item in (state.get("events") or [])[:4] if isinstance(item, dict)]
    if recent:
        parts.append("son olaylar: " + ", ".join(recent))
    return f" ({'; '.join(parts)})"


def live_entry_authority_open(state: dict[str, Any]) -> bool:
    """Yeni giriş yetkisi: elle girişte ARM; otomatik girişte etkin gözetimli oturum.

    `/auto/start` ARM'ı tüketir (armed_until=0) ve otomatik girişler ARM aramaz (execute_live_order yalnız elle girişte ister);
    emir kuyruğundan sonraki yeniden doğrulama da aynı kuralı izlemelidir, yoksa her otomatik giriş 423 ile düşer.
    """
    if is_armed(state):
        return True
    return (
        isinstance(state.get("auto"), dict)
        and auto_session_is_active(state)
        and state.get("live_auto_trade") is True
    )


def live_execution_blocked(state: dict[str, Any]) -> bool:
    return bool(
        account_rate_limit_active(state)
        or state.get("emergency", {}).get("active")
        or state.get("execution_state") == "UNKNOWN"
        or state.get("reconciliation_required")
    )


def auto_session_active(state: dict[str, Any]) -> bool:
    active = bool(state["auto"].get("enabled")) and float(state["auto"].get("session_until") or 0) > time.time()
    if not active:
        state["auto"]["enabled"] = False
        state["auto"]["session_until"] = 0.0
        state["live_auto_trade"] = False
        state["real_trading_locked"] = float(state.get("armed_until") or 0) <= time.time()
    return active


def auto_session_is_active(state: dict[str, Any]) -> bool:
    """Read auto-session status without changing the live execution lock."""
    return bool(state["auto"].get("enabled")) and float(state["auto"].get("session_until") or 0) > time.time()


from .account_fence import ENTRY_ORDER_PATHS  # noqa: E402  (fence giriş emri yolları)


SIDE_FILTERED_PATHS = {"/fapi/v3/positionRisk", "/fapi/v1/openOrders", "/fapi/v1/openAlgoOrders", "/fapi/v1/allOrders",
                       "/fapi/v1/allAlgoOrders", "/fapi/v1/userTrades"}
SIDE_ORDER_PATHS = {"/fapi/v1/order", "/fapi/v1/order/test", "/fapi/v1/algoOrder"}


ACCOUNT_SETTING_PATHS = {"/fapi/v1/positionSide/dual", "/fapi/v1/multiAssetsMargin"}
ACCOUNT_SETTING_TTL_SECONDS = 60.0


class BinanceLiveClient:
    def __init__(self, http: httpx.AsyncClient, api_key: str, secret_key: str, *, require_credentials: bool = True, diagnostic_state: dict[str, Any] | None = None, application: Any | None = None, background_session: bool = False) -> None:
        if require_credentials and (len(api_key) < 10 or len(secret_key) < 10):
            raise LiveExchangeError("Canlı API bağlantısı aktif değil. Borsa Bağlantıları bölümünden gerçek hesap anahtarını kaydedip salt-okunur bağlantıyı aktifleştirin.", http_status=412)
        self.http = http
        self.api_key = api_key
        self.secret_key = secret_key
        self.diagnostic_state = diagnostic_state
        self.application = application
        self.background_session = background_session
        self.time_offset_ms = 0
        self.last_time_sync = 0.0
        self._clock_lock = asyncio.Lock()
        self.position_side: str | None = None  # yalnız Hedge görünümünde LONG/SHORT; tek yön akışında None

    def side_view(self, side: str) -> "BinanceLiveClient":
        """Hedge: motor bu istemciyle yalnız bir tarafı görür ve emirleri o tarafa gider."""
        if side not in {"LONG", "SHORT"}:
            raise LiveExchangeError("Geçersiz pozisyon tarafı; emir gönderilmedi.", http_status=500)
        view = copy.copy(self)
        view.position_side = side
        return view

    @property
    def last_used_weight_1m(self) -> int | None:
        return BINANCE_RATE_LIMITER.snapshot(LIVE_REST_BASE)["used_weight_1m"]

    async def public_get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        if path not in PUBLIC_PATHS:
            raise LiveExchangeError("İzin verilmeyen canlı piyasa API yolu.", http_status=500)
        if self.application is not None:
            from .main import market_data_request
            try:
                response = await market_data_request(
                    self.application,
                    path,
                    params,
                    source="original_live",
                )
                response.raise_for_status()
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code in {418, 429}:
                    error = LiveRateLimitError(
                        "Binance piyasa verisi hız sınırında; yeni giriş gönderilmedi.",
                        retry_after=retry_after_seconds(exc.response),
                        exchange_code=-1003,
                    )
                    error.request_method, error.request_path = "GET", path
                    raise error from exc
                raise LiveExchangeError("Binance piyasa verisi alınamadı; yeni giriş gönderilmedi.",
                                        http_status=503, transient_read_failure=True) from exc
            except httpx.RequestError as exc:
                raise LiveExchangeError("Binance piyasa verisi zaman aşımı veya ağ hatası; yeni giriş gönderilmedi.",
                                        http_status=503, timed_out=isinstance(exc, httpx.TimeoutException),
                                        transient_read_failure=True) from exc
            try:
                payload = response.json()
                if path == "/fapi/v1/time":
                    self.time_offset_ms = int(response.headers["X-Binance-Clock-Offset-Ms"])
            except (ValueError, KeyError) as exc:
                raise LiveExchangeError("Binance piyasa verisi yanıtı doğrulanamadı; yeni giriş gönderilmedi.",
                                        http_status=503, transient_read_failure=True) from exc
            return payload
        return await self._request("GET", path, params or {}, signed=False)

    async def sync_clock(self) -> None:
        if time.monotonic() - self.last_time_sync < 30:
            return
        async with self._clock_lock:
            if time.monotonic() - self.last_time_sync < 30:
                return
            # İstemciler istek başına oluşturulur; her imzalı okuma Binance'e ayrı saat isteği atıyordu. Süreç genelindeki
            # taze ölçüm (30 sn) yeniden kullanılır. Binance hız sınırı/engeli veya yerel bekleme sürerken saat isteği
            # hiç gönderilmez (429 sırasında tekrar istek 418 IP engeline dönüşür); son ölçüm CLOCK_OFFSET_REUSE_SECONDS'a kadar geçerli.
            shared_age = time.monotonic() - _SHARED_CLOCK["synced_at"] if _SHARED_CLOCK["synced_at"] > 0 else None
            service = getattr(getattr(self.application, "state", None), "public_market_data", None)
            limited = BINANCE_GLOBAL_BAN.public_status("render_direct")["active"] or bool(service is not None and service.cooling_down())
            if shared_age is not None and (shared_age < 30 or (limited and shared_age < CLOCK_OFFSET_REUSE_SECONDS)):
                self.time_offset_ms = _SHARED_CLOCK["offset_ms"]
                self.last_time_sync = time.monotonic()
                return
            try:
                if limited and account_egress_route() != "render_direct":
                    # Render çıkışı engelliyken saat, hesap isteklerinin sabit IP'li yolundan (QuotaGuard) ölçülür.
                    await self._request("GET", "/fapi/v1/time", {}, signed=False)
                else:
                    await self.public_get("/fapi/v1/time")
            except LiveExchangeError as exc:
                # Clients are created per request, so reuse the process-wide
                # offset measured recently instead of failing the signed account
                # read. Binance still rejects a truly skewed timestamp (-1021).
                age = time.monotonic() - _SHARED_CLOCK["synced_at"]
                if _SHARED_CLOCK["synced_at"] > 0 and age < CLOCK_OFFSET_REUSE_SECONDS:
                    self.time_offset_ms = _SHARED_CLOCK["offset_ms"]
                    self.last_time_sync = time.monotonic()
                    logger.warning("LIVE_CLOCK_SYNC_SKIPPED reason=%s offset_ms=%s age_seconds=%s",
                                   type(exc).__name__, self.time_offset_ms, round(age))
                    return
                logger.warning("LIVE_CLOCK_SYNC_FAILED reason=%s message=%s", type(exc).__name__, exc)
                raise
            self.last_time_sync = time.monotonic()
            _SHARED_CLOCK["offset_ms"] = self.time_offset_ms
            _SHARED_CLOCK["synced_at"] = self.last_time_sync

    def _require_global_ban_clear(self, method: str, path: str) -> None:
        # Hesap/emir istekleri hesap çıkış yolundan (QuotaGuard varsa sabit IP) gider; yalnız o yola konan engel durdurur.
        ban_status = BINANCE_GLOBAL_BAN.public_status(account_egress_route())
        if not ban_status["active"]:
            return
        error = LiveRateLimitError(
            str(ban_status["message"]),
            retry_after=int(ban_status["remaining_seconds"]),
            exchange_code=-1003,
        )
        error.request_method, error.request_path = method, path
        if method == "GET" and isinstance(self.diagnostic_state, dict):
            begin_account_rate_limit_wait(self.diagnostic_state, error)
        raise error

    async def signed(self, method: str, path: str, params: dict[str, Any] | None = None) -> Any:
        method = method.upper()
        if (method, path) not in PRIVATE_PATHS:
            raise LiveExchangeError("İzin verilmeyen canlı hesap API işlemi.", http_status=500)
        if self.position_side and method == "GET" and path == "/fapi/v1/positionSide/dual":
            return {"dualSidePosition": False}  # motor "tek yön mü" diye sorar; bu görünüm tek yönlüdür
        if self.background_session and not await background_authorization_recent(self.application, self.diagnostic_state):
            raise LiveExchangeError("Canlı oturum iptal edildi veya yetki kanıtı doğrulanamadı.", http_status=423)
        trial_slot, trial_user = False, ""
        if self.application is not None and method == "POST" and path in {"/fapi/v1/order", "/fapi/v1/order/test"} \
                and str((params or {}).get("reduceOnly", "false")).lower() != "true" \
                and str((params or {}).get("closePosition", "false")).lower() != "true":
            from .free_trial import require_background_entry
            authorization = (self.diagnostic_state or {}).get("live_session_authorization") or {}
            trial_user = str(authorization.get("user_id") or "")
            try:
                # Deneme üyesi yalnız elle (arka plan olmayan) girişte ve günlük 5 yeni pozisyon sınırıyla geçer.
                trial_slot = await require_background_entry(self.application, trial_user, live=True,
                                                            trial_entry=not self.background_session, count=path == "/fapi/v1/order")
            except HTTPException as exc:
                raise LiveExchangeError(str(exc.detail), http_status=exc.status_code) from exc
        settings_cache = self._settings_cache(path)
        if settings_cache is not None:
            if method == "GET":
                cached = settings_cache.get((self.api_key, path))
                if cached is not None and cached[0] > time.monotonic():
                    return dict(cached[1])
            else:
                settings_cache.pop((self.api_key, path), None)
        self._require_global_ban_clear(method, path)
        await self.sync_clock()
        # Saat eşitleme sırasında Binance engeli başlamış olabilir: engel bitene kadar (dakikalarca) sessizce beklemek yerine
        # hemen "hız sınırı, X sn sonra" bilgisiyle dön; ekran bekleme süresini gösterir.
        self._require_global_ban_clear(method, path)
        payload = {key: value for key, value in dict(params or {}).items() if value is not None}
        try:
            result = await self._request(method, path, payload, signed=True)
            if self.position_side and method == "GET" and path in SIDE_FILTERED_PATHS and isinstance(result, list):
                result = [row for row in result if str(row.get("positionSide") or "BOTH").upper() == self.position_side]
            if settings_cache is not None and method == "GET" and isinstance(result, dict):
                settings_cache[(self.api_key, path)] = (time.monotonic() + ACCOUNT_SETTING_TTL_SECONDS, dict(result))
            return result
        except LiveExchangeError as exc:
            if trial_slot and not exc.unknown_execution and not exc.timed_out:
                await self._refund_trial_slot(trial_user)  # borsa emri açıkça reddetti: deneme hakkı yenmez
            raise

    def _settings_cache(self, path: str) -> dict | None:
        """Hedge / multi-assets modu nadiren değişir ama her okuması 30 ağırlık: kısa süre saklanır."""
        state = getattr(self.application, "state", None)
        if state is None or path not in ACCOUNT_SETTING_PATHS:
            return None
        if not isinstance(getattr(state, "live_setting_cache", None), dict):
            state.live_setting_cache = {}
        return state.live_setting_cache

    async def _refund_trial_slot(self, user_id: str) -> None:
        pool = getattr(getattr(self.application, "state", None), "db_pool", None)
        if pool is None:
            return
        try:
            from . import live_access
            async with pool.acquire() as conn:
                await live_access.refund_trial_entry(conn, user_id)
        except Exception as exc:  # noqa: BLE001 -- geri verme başarısızsa hak harcanmış kalır (güvenli taraf)
            logger.warning("Trial entry refund failed type=%s", type(exc).__name__)

    async def api_key_request(self, method: str, path: str) -> Any:
        """Call the official USER_STREAM endpoints without a request signature."""
        method = method.upper()
        if (method, path) not in API_KEY_PATHS:
            raise LiveExchangeError("İzin verilmeyen canlı kullanıcı akışı işlemi.", http_status=500)
        self._require_global_ban_clear(method, path)
        return await self._request(method, path, {}, signed=False, api_key_header=True)

    async def _request(
        self,
        method: str,
        path: str,
        params: dict[str, Any],
        *,
        signed: bool,
        api_key_header: bool = False,
    ) -> Any:
        """Giriş emirleri uçuş kaydıyla sarılır: fence aktifse gönderilmez; gönderim bitince kayıt silinir."""
        if not (signed and method == "POST" and path in ENTRY_ORDER_PATHS):
            return await self._request_unfenced(method, path, params, signed=signed, api_key_header=api_key_header)
        from .account_fence import FenceError, begin_entry, end_entry, is_reduce_only_exit
        if is_reduce_only_exit(params):
            return await self._request_unfenced(method, path, params, signed=signed, api_key_header=api_key_header)
        authorization = (self.diagnostic_state or {}).get("live_session_authorization") or {}
        try:
            token = await begin_entry(self.application, str(authorization.get("user_id") or ""))
        except FenceError as exc:
            raise LiveExchangeError("Hesap silme süreci için yeni giriş emirleri engellendi.", http_status=423) from exc
        try:
            return await self._request_unfenced(method, path, params, signed=signed, api_key_header=api_key_header)
        finally:
            await end_entry(self.application, token)

    async def _request_unfenced(
        self,
        method: str,
        path: str,
        params: dict[str, Any],
        *,
        signed: bool,
        api_key_header: bool = False,
    ) -> Any:
        if (signed or api_key_header) and self.background_session:
            if not await background_authorization_recent(self.application, self.diagnostic_state):
                raise LiveExchangeError("Canlı oturum iptal edildi veya yetki kanıtı doğrulanamadı.", http_status=423)
        if method == "POST" and path in {"/fapi/v1/order", "/fapi/v1/order/test"} \
                and not _truthy(params.get("reduceOnly")) and not _truthy(params.get("closePosition")):
            from . import original_v2_live
            if original_v2_live.fill_locked(self.diagnostic_state or {}):
                raise LiveExchangeError("Dolum güvenlik kilidi aktif; yeni LIVE giriş gönderilmedi.", http_status=423)
        url = f"{LIVE_REST_BASE}{path}"
        if not url.startswith(f"{LIVE_REST_BASE}/"):
            raise LiveExchangeError("Canlı Binance sunucu kilidi doğrulanamadı.", http_status=500)
        headers = {"X-MBX-APIKEY": self.api_key} if signed or api_key_header else {}
        started = time.perf_counter()
        try:
            # Kullanıcının tarayıcıdan verdiği değiştirici işlemler (emir, kapatma, stop/hedef) arka plan okumalarının
            # arkasında beklemesin; koruma döngüsünün öncelikli kalması aynen korunur.
            priority = (method != "GET" and not self.background_session) or (self.background_session and any(live_plan_is_active(plan) for plan in (self.diagnostic_state or {}).get("plans", {}).values() if isinstance(plan, dict)))
            source = "live_protection" if priority else "live_background" if self.background_session else "live_browser"
            async with BINANCE_RATE_LIMITER.slot(
                LIVE_REST_BASE,
                priority=priority,
                source=source,
                egress_route=account_egress_route(),
                urgent=priority or not self.background_session,
            ) as rate_limit:
                if method == "POST" and path in {"/fapi/v1/order", "/fapi/v1/order/test"} and not _truthy(params.get("reduceOnly")) and not _truthy(params.get("closePosition")):
                    if account_rate_limit_active(self.diagnostic_state or {}):
                        raise LiveExchangeError("Hesap yeniden doğrulanana kadar yeni LIVE giriş kapalı.", http_status=423)
                    if self.background_session and not await background_authorization_active(self.application, self.diagnostic_state):
                        raise LiveExchangeError("Canlı oturum yetkisi doğrulanamadı; yeni giriş gönderilmedi.", http_status=423)
                    if isinstance(self.diagnostic_state, dict) and (not live_entry_authority_open(self.diagnostic_state) or live_execution_blocked(self.diagnostic_state) or self.diagnostic_state.get("real_trading_locked") is not False):
                        raise LiveExchangeError(f"Kuyruk beklemesinden sonra LIVE giriş yetkisi kapalı; emir gönderilmedi.{live_lock_detail(self.diagnostic_state)}", http_status=423)
                self._require_global_ban_clear(method, path)
                if method != "GET" and self.application is not None:
                    store = getattr(self.application.state, "live_account_cache", None)
                    if store is not None:
                        store.update(value=None, expires=0.0, generation=store.get("generation", 0) + 1)
                # Taraf, tüm giriş/çıkış kontrollerinden SONRA yazılır: kontroller reduceOnly ile çıkışı tanımaya devam eder.
                # Binance Hedge modunda reduceOnly kabul etmez.
                if self.position_side and method == "POST" and path in SIDE_ORDER_PATHS:
                    params = {key: value for key, value in params.items() if key != "reduceOnly"}
                    params["positionSide"] = self.position_side
                if signed:
                    params = {**params, "timestamp": int(time.time() * 1000) + self.time_offset_ms, "recvWindow": 5000}
                    query = urlencode(list(params.items()), doseq=True)
                    signature = hmac.new(self.secret_key.encode("utf-8"), query.encode("utf-8"), hashlib.sha256).hexdigest()
                    request_url = f"{url}?{query}&signature={signature}"
                else:
                    request_url = url
                before = int(time.time() * 1000)
                response = await self.http.request(method, request_url, params=None if signed else params, headers=headers)
                after = int(time.time() * 1000)
                rate_limit.observe(response)
        except httpx.TimeoutException as exc:
            transient_read_failure = is_transient_read_request(method, path, exc)
            await self._record_request_error(method, path, exc, params=params, elapsed_ms=(time.perf_counter() - started) * 1000, timed_out=True, transient_read_failure=transient_read_failure)
            raise LiveExchangeError(
                "Canlı salt-okunur veri geçici olarak alınamadı." if transient_read_failure else "Canlı emir sonucu belirsiz; zaman aşımı sonrası yeni emir gönderilmedi.",
                unknown_execution=not transient_read_failure,
                timed_out=True,
                transient_read_failure=transient_read_failure,
                request_method=method,
                request_path=path,
            ) from exc
        except httpx.RequestError as exc:
            transient_read_failure = is_transient_read_request(method, path, exc)
            await self._record_request_error(method, path, exc, params=params, elapsed_ms=(time.perf_counter() - started) * 1000, transient_read_failure=transient_read_failure)
            raise LiveExchangeError(
                "Canlı salt-okunur veri geçici olarak alınamadı." if transient_read_failure else "Canlı emir sonucu belirsiz; ağ bağlantısı kesildi ve yeni emir gönderilmedi.",
                unknown_execution=not transient_read_failure,
                transient_read_failure=transient_read_failure,
                request_method=method,
                request_path=path,
            ) from exc
        if response.status_code >= 400:
            try:
                body = response.json()
            except (ValueError, json.JSONDecodeError):
                body = {}
            code = body.get("code") if isinstance(body, dict) else None
            from .exchange_connections import exchange_rejection_message
            message = exchange_rejection_message(code)
            if response.status_code in {429, 418}:
                await self._record_exchange_error(method, path, params, "RATE_LIMITED", message, code, (time.perf_counter() - started) * 1000)
                message = "Binance API hız sınırı; yeni emir gönderilmedi. Geri çekilme süresi bekleniyor."
                retry_after = retry_after_seconds(response)
                logger.warning(
                    "LIVE Binance rate limit: method=%s path=%s status=%s code=%s retry_after_seconds=%s used_weight_1m=%s",
                    method,
                    path,
                    response.status_code,
                    code,
                    retry_after,
                    self.last_used_weight_1m,
                )
                error = LiveRateLimitError(message, retry_after=retry_after, exchange_code=int(code) if isinstance(code, int) else None)
                error.request_method, error.request_path = method, path
                if method == "GET" and signed and isinstance(self.diagnostic_state, dict):
                    begin_account_rate_limit_wait(self.diagnostic_state, error)
                raise error
            unknown = response.status_code >= 500
            if unknown:
                message = "Emir yürütme sonucu belirsiz; benzersiz emir kimliğiyle sorgulanacak, kör tekrar yapılmayacak."
            await self._record_exchange_error(method, path, params, self._exchange_error_code(response.status_code, code, method), message, code, (time.perf_counter() - started) * 1000)
            raise LiveExchangeError(message, http_status=429 if response.status_code in {429, 418} else 502, exchange_code=int(code) if isinstance(code, int) else None, unknown_execution=unknown,
                                    check_key="tradfi_agreement" if code == -4411 else None)
        if isinstance(self.diagnostic_state, dict):
            heartbeat = self.diagnostic_state.setdefault("heartbeat", {})
            heartbeat.update({"last_heartbeat": now_iso(), "last_heartbeat_epoch": time.time()})
        recover_transient_market_data(self.diagnostic_state, method, path)
        try:
            payload = response.json()
        except (ValueError, json.JSONDecodeError):
            payload = {}
        if method == "GET" and path == "/fapi/v1/time" and not signed:
            self.time_offset_ms = int(payload["serverTime"]) - ((before + after) // 2)
        if isinstance(self.diagnostic_state, dict):
            heartbeat = self.diagnostic_state.setdefault("heartbeat", {})
            snapshot = self.diagnostic_state.get("snapshot") if isinstance(self.diagnostic_state.get("snapshot"), dict) else {}
            heartbeat.update({
                "last_heartbeat": now_iso(), "last_heartbeat_epoch": time.time(),
                "open_orders": len(snapshot.get("open_orders", [])), "open_positions": len([item for item in snapshot.get("positions", []) if float(item.get("quantity") or item.get("positionAmt") or 0) != 0]),
            })
            if method == "POST" and path in {"/fapi/v1/order", "/fapi/v1/algoOrder"}:
                heartbeat["last_successful_order"] = now_iso()
        if method != "GET" and self.application is not None:
            # Emir/ayar yanıtı geldi: istek öncesinde silinen hesap özeti bu sırada eski (pozisyonsuz) halde yeniden önbelleğe
            # girmiş olabilir; açık pozisyon listesi 10-30 sn gecikmesin diye yanıttan sonra bir kez daha geçersiz kıl.
            store = getattr(self.application.state, "live_account_cache", None)
            if store is not None:
                store.update(value=None, expires=0.0, generation=store.get("generation", 0) + 1)
        return payload

    @staticmethod
    def _exchange_error_code(status: int, code: Any, method: str = "POST") -> str:
        if status in {429, 418}: return "RATE_LIMITED"
        if status >= 500: return "EXCHANGE_DOWN"
        if code in {-2015, -2014}: return "API_KEY_PERMISSION"
        # Okuma (GET) isteğinde "emir bulunamadı" gerçek bir ret değildir (uzlaştırma sorgusu); olay listesini ORDER_REJECTED ile doldurmasın.
        if method == "GET" and code in {-2011, -2013}: return "ORDER_LOOKUP_MISS"
        if code in {-2011, -2013}: return "ORDER_REJECTED"
        if code in {-2019, -2022}: return "INSUFFICIENT_BALANCE"
        if code in {-1111, -1013}: return "PRICE_FILTER"
        if method == "GET": return "EXCHANGE_REQUEST_REJECTED"
        return "ORDER_REJECTED"

    async def _record_exchange_error(self, method: str, path: str, params: dict[str, Any], code: str, message: str, exchange_code: Any, elapsed_ms: float) -> None:
        await log_event(getattr(self.application.state, "db_pool", None) if self.application is not None else None, build_error_event(
            source="backend", service="live_trading", kind="ExchangeError", code=code, message=message,
            severity="CRITICAL" if code in {"STOP_LOSS_FAILED", "KILL_SWITCH_TRIGGERED"} else "WARNING" if code == "ORDER_LOOKUP_MISS" else "ERROR",
            route=path, method=method, user_id=((self.diagnostic_state or {}).get("live_session_authorization") or {}).get("user_id"),
            context={"exchange": "BINANCE", "symbol": params.get("symbol"), "direction": params.get("side"), "order_type": params.get("type"), "quantity": params.get("quantity"), "price": params.get("price"), "order_id": params.get("orderId"), "bot": "V25", "raw_exchange_code": exchange_code},
            details={"response_time_ms": round(elapsed_ms, 2), "attempt": 1, "params": params},
        ))

    def safe_request_error(self, error: BaseException) -> str:
        message = str(error)
        for value in (self.api_key, self.secret_key):
            if value:
                message = message.replace(value, "[gizli]")
        return sanitized_exception_message(message)


    async def _record_request_error(self, method: str, path: str, error: BaseException, *, params: dict[str, Any], elapsed_ms: float, timed_out: bool = False, transient_read_failure: bool = False) -> None:
        state = self.diagnostic_state
        if not isinstance(state, dict):
            return
        timeout = getattr(self.http, "timeout", None)
        timeout_config = {
            "connect": getattr(timeout, "connect", None),
            "read": getattr(timeout, "read", None),
            "write": getattr(timeout, "write", None),
            "pool": getattr(timeout, "pool", None),
        }
        connection = state.get("connection") if isinstance(state.get("connection"), dict) else {}
        add_event(
            state,
            "LIVE_REQUEST_ERROR",
            "Binance canlı API isteği başarısız oldu; yeni emir gönderilmedi.",
            method=method.upper(),
            endpoint=path,
            exception_type="LiveExchangeError",
            httpx_error_type=type(error).__name__,
            error_message=self.safe_request_error(error),
            timed_out=timed_out,
            timeout_seconds=timeout_config,
            retry_count=int(connection.get("retry_count") or 0),
            request_attempt=1,
            retry_policy="NO_PER_REQUEST_RETRY",
            transient_read_failure=transient_read_failure,
        )
        await log_event(getattr(self.application.state, "db_pool", None) if self.application is not None else None, build_error_event(
            source="backend", service="live_trading", kind=type(error).__name__, code="EXCHANGE_TIMEOUT" if timed_out else "EXCHANGE_DOWN",
            message=self.safe_request_error(error), severity="ERROR", route=path, method=method,
            user_id=((state or {}).get("live_session_authorization") or {}).get("user_id"),
            context={"exchange": "BINANCE", "symbol": params.get("symbol"), "direction": params.get("side"), "order_type": params.get("type"), "quantity": params.get("quantity"), "price": params.get("price"), "bot": "V25"},
            details={"response_time_ms": round(elapsed_ms, 2), "attempt": 1, "timed_out": timed_out, "params": params},
        ))


def client_for(
    application: Any,
    request: Request | None = None,
    credentials: tuple[str, str] | None = None,
) -> BinanceLiveClient:
    api_key, secret_key = credentials or live_credentials_status(request)[:2]
    return BinanceLiveClient(
        application.state.http, api_key, secret_key,
        diagnostic_state=getattr(application.state, "v25_execution", None),
        application=application, background_session=request is None,
    )


def client_for_with_credentials(
    application: Any,
    credentials: tuple[str, str],
    request: Request | None = None,
) -> BinanceLiveClient:
    if "credentials" in inspect.signature(client_for).parameters:
        return client_for(application, request, credentials=credentials)
    return client_for(application, request)


def public_client_for(application: Any) -> BinanceLiveClient:
    """Public Futures market data remains visible before API setup."""
    return BinanceLiveClient(application.state.http, "", "", require_credentials=False, diagnostic_state=getattr(application.state, "v25_execution", None), application=application)


def safe_exchange_error(exc: LiveExchangeError | BinanceDemoError) -> HTTPException:
    code = getattr(exc, "exchange_code", None)
    suffix = f" (Binance kodu: {code})" if code is not None else ""
    error = HTTPException(getattr(exc, "http_status", 502), f"{exc}{suffix}")
    if isinstance(exc, LiveExchangeError):
        setattr(error, "check_key", exc.check_key)
    return error


DEFAULT_TP1_FRACTION = Decimal("0.60")


def plan_tp1_fraction(plan: dict[str, Any]) -> Decimal:
    """TP1'de kapanacak oran. Plan kendi oranını taşır; alanı olmayan ya da geçersiz planlar eski %60'ta kalır."""
    raw = plan.get("tp1_fraction")
    if raw is None:
        return DEFAULT_TP1_FRACTION
    try:
        value = Decimal(str(raw))
    except (ArithmeticError, ValueError):
        return DEFAULT_TP1_FRACTION
    if not value.is_finite() or not Decimal("0") < value < Decimal("1"):
        return DEFAULT_TP1_FRACTION
    return value


def validate_protection_readiness(spec: dict[str, Any], policy: dict[str, Any]) -> None:
    if spec.get("no_targets"):
        # Bilerek hedefsiz: hedef doğrulanmaz. Stop varsa yönüne göre giriş ile doğru tarafta olmalı.
        if spec.get("targets"):
            raise LiveExchangeError("Hedefsiz plan hedef içeremez; emir gönderilmedi.", http_status=422)
        if spec.get("no_stop"):
            return
        try:
            entry = Decimal(str(spec["entry_price"]))
            stop = Decimal(str(spec["stop_loss"]))
        except (KeyError, TypeError, ValueError, ArithmeticError) as exc:
            raise LiveExchangeError("Canlı koruma planı doğrulanamadı; emir gönderilmedi.", http_status=422) from exc
        if not (entry.is_finite() and stop.is_finite() and entry > 0 and stop > 0):
            raise LiveExchangeError("Canlı koruma seviyeleri geçersiz; emir gönderilmedi.", http_status=422)
        direction = str(spec.get("direction") or "").upper()
        if (direction == "LONG" and not stop < entry) or (direction == "SHORT" and not entry < stop):
            raise LiveExchangeError("Canlı Stop, giriş fiyatının zarar tarafında olmalı; emir gönderilmedi.", http_status=422)
        if not sanitize_execution_policy(policy).get("stop_required", True):
            raise LiveExchangeError("Canlı giriş için Stop koruması zorunludur.", http_status=423)
        return
    if spec.get("no_stop"):
        # Bilerek stopsuz: yalnız giriş ve hedef seviyeleri doğrulanır.
        try:
            entry = Decimal(str(spec["entry_price"]))
            targets = [Decimal(str(value)) for value in spec["targets"]]
            quantity = Decimal(str(spec["quantity"]))
        except (KeyError, TypeError, ValueError, ArithmeticError) as exc:
            raise LiveExchangeError("Canlı koruma planı doğrulanamadı; emir gönderilmedi.", http_status=422) from exc
        if not all(value.is_finite() and value > 0 for value in [entry, quantity, *targets]) or len(targets) != 3:
            raise LiveExchangeError("Canlı hedef seviyeleri geçersiz; emir gönderilmedi.", http_status=422)
        direction = str(spec.get("direction") or "").upper()
        if direction == "LONG" and not (entry < targets[0] <= targets[1] <= targets[2]):
            raise LiveExchangeError("Canlı LONG hedef seviyeleri geçersiz; emir gönderilmedi.", http_status=422)
        if direction == "SHORT" and not (targets[2] <= targets[1] <= targets[0] < entry):
            raise LiveExchangeError("Canlı SHORT hedef seviyeleri geçersiz; emir gönderilmedi.", http_status=422)
        return
    if not sanitize_execution_policy(policy).get("stop_required", True):
        raise LiveExchangeError("Canlı giriş için Stop koruması zorunludur.", http_status=423)
    try:
        entry = Decimal(str(spec["entry_price"]))
        stop = Decimal(str(spec["stop_loss"]))
        targets = [Decimal(str(value)) for value in spec["targets"]]
        quantity = Decimal(str(spec["quantity"]))
    except (KeyError, TypeError, ValueError, ArithmeticError) as exc:
        raise LiveExchangeError("Canlı koruma planı doğrulanamadı; emir gönderilmedi.", http_status=422) from exc
    values = [entry, stop, quantity, *targets]
    if not all(value.is_finite() and value > 0 for value in values):
        raise LiveExchangeError("Canlı koruma seviyeleri geçersiz; emir gönderilmedi.", http_status=422)
    if len(targets) != 3 or any(target == entry for target in targets):
        raise LiveExchangeError("Canlı TP koruma planı eksik veya geçersiz; emir gönderilmedi.", http_status=422)
    direction = str(spec.get("direction") or "").upper()
    if direction == "LONG" and not (stop < entry < targets[0] <= targets[1] <= targets[2]):
        raise LiveExchangeError("Canlı LONG koruma seviyeleri geçersiz; emir gönderilmedi.", http_status=422)
    if direction == "SHORT" and not (targets[2] <= targets[1] <= targets[0] < entry < stop):
        raise LiveExchangeError("Canlı SHORT koruma seviyeleri geçersiz; emir gönderilmedi.", http_status=422)


async def live_symbol_rules(client: BinanceLiveClient, symbol: str, order_type: str) -> dict[str, Decimal]:
    payload = await client.public_get("/fapi/v1/exchangeInfo")
    row = next((item for item in payload.get("symbols", []) if item.get("symbol") == symbol), None)
    if not row or row.get("status") != "TRADING":
        raise LiveExchangeError(f"{symbol} canlı Futures işlemlerine açık değil.", http_status=422)
    filters = {item.get("filterType"): item for item in row.get("filters", [])}
    lot = filters.get("MARKET_LOT_SIZE" if order_type == "MARKET" else "LOT_SIZE") or filters.get("LOT_SIZE", {})
    price_filter = filters.get("PRICE_FILTER", {})
    notional_filter = filters.get("MIN_NOTIONAL", {}) or filters.get("NOTIONAL", {})
    if not instruments.manual_perpetual(row):
        raise LiveExchangeError(f"{symbol} yalnızca USDT perpetual canlı Futures sözleşmesi olmalı.", http_status=422)
    return {
        "step": Decimal(str(lot.get("stepSize", "0.001"))),
        "min_qty": Decimal(str(lot.get("minQty", "0"))),
        "max_qty": Decimal(str(lot.get("maxQty", "999999999"))),
        "tick": Decimal(str(price_filter.get("tickSize", "0.01"))),
        "min_notional": Decimal(str(notional_filter.get("notional", "0"))),
    }


async def set_live_isolated_margin(client: BinanceLiveClient, symbol: str) -> str:
    try:
        await client.signed("POST", "/fapi/v1/marginType", {"symbol": symbol, "marginType": "ISOLATED"})
        return "ISOLATED"
    except LiveExchangeError as exc:
        if exc.exchange_code == -4046:
            return "ISOLATED"
        if exc.exchange_code == -4168:
            raise LiveExchangeError("LIVE giriş için isolated marjin zorunlu; CROSSED/multi-assets desteklenmiyor.", http_status=409, exchange_code=exc.exchange_code) from exc
        if exc.exchange_code is not None:
            raise
        raise


async def apply_live_verified_leverage(
    client: BinanceLiveClient,
    symbol: str,
    requested: int,
    expected_margin_type: str = "ISOLATED",
) -> dict[str, Any]:
    response = await client.signed("POST", "/fapi/v1/leverage", {"symbol": symbol, "leverage": requested})
    verify_leverage_response(response, symbol, requested)
    configuration = await client.signed("GET", "/fapi/v1/symbolConfig", {"symbol": symbol})
    return verify_symbol_configuration(configuration, symbol, requested, expected_margin_type=expected_margin_type)


async def account_snapshot(
    client: Any,
    request_id: str | None = None,
    evidence_state: dict[str, Any] | None = None,
    *,
    cached: bool = False,
    source: str = "entry_verification",
) -> dict[str, Any]:
    application = getattr(client, "application", None)
    if application is not None and not getattr(client, "position_side", None):
        import copy
        state = application.state.v25_execution
        authorization = state.get("live_session_authorization") or {}
        identity = hashlib.sha256(f"{client.api_key}:{client.secret_key}".encode()).hexdigest()
        key = (identity, authorization.get("user_id"), authorization.get("session_id"))
        store = getattr(application.state, "live_account_cache", None)
        if store is None:
            store = application.state.live_account_cache = {"lock": asyncio.Lock(), "key": None, "value": None, "expires": 0.0, "hits": 0, "refreshes": 0, "generation": 0}
        async with store["lock"]:
            wait = state.get("account_rate_limit") or {}
            if account_rate_limit_active(state) and wait["retry_until_epoch"] > time.time():
                raise LiveRateLimitError("Binance hesap bekleme süresi devam ediyor; yeni sorgu gönderilmedi.", retry_after=math.ceil(wait["retry_until_epoch"] - time.time()))
            if cached and not account_rate_limit_active(state) and store["key"] == key and store["value"] is not None and store["expires"] > time.monotonic():
                store["hits"] += 1
                return copy.deepcopy(store["value"])
            started = time.monotonic()
            generation = store.get("generation", 0)
            weight_before = getattr(client, "last_used_weight_1m", None)
            try:
                result = await _live_account_snapshot(client, request_id, evidence_state)
            except LiveRateLimitError as exc:
                store.update(value=None, expires=0.0)
                if not account_rate_limit_active(state):
                    begin_account_rate_limit_wait(state, exc)
                raise
            except Exception:
                store.update(value=None, expires=0.0)
                raise
            protected = any(live_plan_is_active(plan) for plan in state.get("plans", {}).values() if isinstance(plan, dict))
            weight_after = getattr(client, "last_used_weight_1m", None)
            observed_weight = max(120, weight_after - weight_before) if isinstance(weight_before, int) and isinstance(weight_after, int) else 120
            weight_interval = math.ceil(observed_weight * 60 / max(1, BINANCE_REQUEST_WEIGHT_LIMIT_1M * 0.30))
            ttl = 10 if protected or result.get("positions") else max(30, weight_interval)
            if generation == store.get("generation", 0) and result.get("open_algo_orders_available") is True:
                store.update(key=key, value=copy.deepcopy(result), expires=time.monotonic() + ttl)
            if account_rate_limit_active(state):
                account_rate_limit_wait_seconds(state)
                state["account_rate_limit"] = None
                add_event(state, "LIVE_ACCOUNT_RATE_LIMIT_RECOVERED", "Binance hesap bilgileri yeniden doğrulandı; önceki ARM süresi uzatılmadı.")
            if clear_transient_emergency_after_clean_snapshot(state):
                persist_state(state)
            store["refreshes"] += 1
            logger.info("LIVE_ACCOUNT_SNAPSHOT source=%s refresh_seconds=%s elapsed_ms=%s cache_hits=%s upstream_refreshes=%s budget_weight=%s", source, ttl, round((time.monotonic() - started) * 1000), store["hits"], store["refreshes"], observed_weight)
            return result
    return await _live_account_snapshot(client, request_id, evidence_state)


async def _live_account_snapshot(client: Any, request_id: str | None, evidence_state: dict[str, Any] | None) -> dict[str, Any]:
    result = await exchange_account_snapshot(client, request_id=request_id, evidence_state=evidence_state)
    if result.get("multi_assets_mode") is None:
        payload = await client.signed("GET", "/fapi/v1/multiAssetsMargin")
        value = payload.get("multiAssetsMargin") if isinstance(payload, dict) else None
        if str(value).lower() not in {"true", "false"}:
            logger.error("LIVE_MULTI_ASSETS_MODE_UNKNOWN")
            raise LiveExchangeError("Canlı hesabın multi-assets modu doğrulanamadı.", http_status=409)
        result["multi_assets_mode"] = str(value).lower() == "true"
    return result


def validate_live_isolated_snapshot(snapshot: dict[str, Any], policy: dict[str, Any]) -> None:
    if policy.get("require_isolated") is not True:
        raise LiveExchangeError("LIVE giriş isolated marjin politikasını zorunlu tutar.", http_status=409)
    if snapshot.get("multi_assets_mode") is not False:
        raise LiveExchangeError("LIVE giriş için multi-assets kapalı ve isolated marjin doğrulanmış olmalı.", http_status=409)


async def live_liquidation_risk(client: BinanceLiveClient, spec: dict[str, Any], policy: dict[str, Any]) -> dict[str, Any]:
    payload = await client.signed("GET", "/fapi/v1/leverageBracket", {"symbol": spec["symbol"]})
    observation.emit("candidate", symbol=spec["symbol"], brackets=payload, spec=spec)
    try:
        result = isolated_liquidation_risk(spec, payload, policy)
        observation.emit("candidate", symbol=spec["symbol"], liquidation_passed=True)
        return result
    except ValueError as exc:
        observation.emit("candidate", symbol=spec["symbol"], liquidation_passed=False, first_reject="LIQUIDATION_BUFFER")
        logger.warning("LIVE_LIQUIDATION_GATE_REJECTED symbol=%s reason=%s", spec["symbol"], exc)
        raise LiveExchangeError(f"Likidasyon güvenliği doğrulanamadı: {friendly_reason(str(exc))}", http_status=409) from exc


async def ticker_price(client: BinanceLiveClient, symbol: str) -> Decimal:
    payload = await client.public_get("/fapi/v1/ticker/price", {"symbol": symbol})
    price = Decimal(str(payload.get("price", "0")))
    if price <= 0:
        raise LiveExchangeError("Canlı piyasa fiyatı alınamadı.")
    return price


async def spread_bps(client: BinanceLiveClient, symbol: str) -> float:
    payload = await client.public_get("/fapi/v1/ticker/bookTicker", {"symbol": symbol})
    bid, ask = Decimal(str(payload.get("bidPrice", "0"))), Decimal(str(payload.get("askPrice", "0")))
    midpoint = (bid + ask) / 2
    if min(bid, ask, midpoint) <= 0 or ask < bid:
        raise LiveExchangeError("Canlı alış-satış makası okunamadı.")
    return float((ask - bid) / midpoint * Decimal("10000"))


def rank_market_tickers(
    exchange_info: Any,
    tickers: Any,
    *,
    market_limit: int = MARKET_SCAN_LIMIT,
    candidate_limit: int = DEEP_ANALYSIS_LIMIT,
    excluded_symbols: set[str] | None = None,
    allowed_symbols: set[str] | None = None,
    diagnostics: dict[str, Any] | None = None,
    min_move_pct: float | None = None,
    include_tradfi: bool = False,
) -> list[dict[str, Any]]:
    # include_tradfi yalnız Kais Long (canlı/demo) içindir; diğer taramalar kripto-only kalır.
    # min_move_pct=None: eski davranış (MIN_24H_MOVE_PCT). Yalnız Original V2 yeni giriş modeli 0 verir (hareket süzgeci yok).
    minimum_move = MIN_24H_MOVE_PCT if min_move_pct is None else float(min_move_pct)
    rejected_counts: dict[str, int] = {}
    rejected_by_symbol: dict[str, str] = {}
    if diagnostics is not None:
        diagnostics.clear()

    def reject(reason: str, symbol: str | None = None) -> None:
        rejected_counts[reason] = rejected_counts.get(reason, 0) + 1
        if symbol and symbol not in rejected_by_symbol:
            rejected_by_symbol[symbol] = reason

    eligible = {
        item.get("symbol")
        for item in exchange_info.get("symbols", [])
        if isinstance(item, dict)
        and item.get("status") == "TRADING"
        and (instruments.crypto_perpetual(item)
             or (include_tradfi and instruments.manual_perpetual(item) and instruments.is_tradfi(item)))
    } if isinstance(exchange_info, dict) else set()
    excluded = excluded_symbols or set()
    liquid: list[dict[str, Any]] = []
    for ticker in tickers if isinstance(tickers, list) else []:
        if not isinstance(ticker, dict):
            reject("invalid_market_data")
            continue
        symbol = str(ticker.get("symbol") or "")
        base = symbol[:-4] if symbol.endswith("USDT") else ""
        if symbol in excluded:
            reject("position_limit", symbol)
            continue
        if symbol not in eligible or (allowed_symbols is not None and symbol not in allowed_symbols) or base in BLOCKED_BASE_ASSETS:
            reject("market_filter", symbol or None)
            continue
        if any(word in base for word in ("UP", "DOWN", "BULL", "BEAR")):
            reject("market_filter", symbol)
            continue
        try:
            volume = float(ticker.get("quoteVolume") or 0)
            move = abs(float(ticker.get("priceChangePercent") or 0))
            price = float(ticker.get("lastPrice") or 0)
        except (TypeError, ValueError):
            reject("invalid_market_data", symbol)
            continue
        if volume < MIN_24H_QUOTE_VOLUME:
            reject("market_volume", symbol)
            continue
        if move < minimum_move:
            reject("market_move", symbol)
            continue
        if price <= 0:
            reject("invalid_market_data", symbol)
            continue
        liquid.append({
            "symbol": symbol,
            "price": price,
            "volume": volume,
            "change": float(ticker.get("priceChangePercent") or 0),
            "_move": move,
        })
    liquid.sort(key=lambda item: item["volume"], reverse=True)
    ranked = []
    for item in liquid[:market_limit]:
        item["opportunity_score"] = round(item.pop("_move") * 0.35 + min(item["volume"] / 10_000_000, 100) * 0.65, 4)
        ranked.append(item)
    ranked.sort(key=lambda item: (item["opportunity_score"], item["volume"]), reverse=True)
    selected = ranked[:min(market_limit, candidate_limit)]
    selected_symbols = {item["symbol"] for item in selected}
    for item in ranked:
        if item["symbol"] not in selected_symbols:
            reject("market_shortlist", item["symbol"])
    for item in liquid[market_limit:]:
        reject("market_shortlist", item["symbol"])
    if diagnostics is not None:
        diagnostics.update({
            "rejection_counts": rejected_counts,
            "rejection_by_symbol": rejected_by_symbol,
            "selected_symbols": [item["symbol"] for item in selected],
        })
    return selected


def live_auto_symbol_scope(state: dict[str, Any]) -> list[str]:
    symbols = state["policy"].get("allowed_symbols")
    if not isinstance(symbols, list):
        return []
    return sanitize_execution_policy({"allowed_symbols": symbols}, preserve_empty_allowed_symbols=True)["allowed_symbols"]


def record_maintenance_entry_skip(state: dict[str, Any]) -> None:
    """Website maintenance blocks only NEW automatic entries: record an expected skip.

    Deliberately touches nothing else - no ARM/lock/connection fields, no events,
    no failure diagnostics - so reconciliation and protection state stay as they were."""
    state["auto"].update({
        "last_skip_reason": MAINTENANCE_SKIP_REASON,
        "last_cycle_stage": "skipped",
        "last_decision": "Bakım modu aktif; yeni otomatik canlı giriş yapılmadı.",
    })
    automation_telemetry("AUTOMATION_SKIP reason=maintenance", reason=MAINTENANCE_SKIP_REASON)


def record_auto_symbol_block(state: dict[str, Any], reason: str, symbol: str | None = None) -> str:
    message = (
        "İzinli parite listesi boş veya geçersiz; LIVE Auto Trade yeni emir açmaz."
        if reason == "allowed_symbols_empty"
        else f"{symbol} kayıtlı izinli parite listesinde değil; LIVE Auto Trade emri reddedildi."
    )
    if state["auto"].get("last_skip_reason") != reason or state["auto"].get("last_decision") != message:
        add_event(state, "LIVE_AUTO_SYMBOL_BLOCKED", message, reason=reason, symbol=symbol)
    state["auto"].update({"last_skip_reason": reason, "last_cycle_stage": "skipped", "last_decision": message, "last_error": message})
    automation_telemetry(f"AUTOMATION_SKIP reason={reason} symbol={symbol or 'NONE'}", reason=reason)
    persist_state(state)
    return message


def ensure_live_auto_symbol_allowed(state: dict[str, Any], symbol: str) -> None:
    scope = live_auto_symbol_scope(state)
    if not scope:
        observation.emit("candidate", symbol=symbol, first_reject="ALLOWED_SYMBOLS_EMPTY")
        raise LiveExchangeError(record_auto_symbol_block(state, "allowed_symbols_empty"), http_status=423)
    if symbol not in scope:
        observation.emit("candidate", symbol=symbol, first_reject="SYMBOL_NOT_ALLOWED")
        raise LiveExchangeError(record_auto_symbol_block(state, "symbol_not_allowed", symbol), http_status=422)


async def scan_market_candidates(
    client: BinanceLiveClient,
    snapshot: dict[str, Any],
    allowed_symbols: list[str] | None = None,
) -> list[dict[str, Any]]:
    symbol_scope = set(allowed_symbols or [])
    if not symbol_scope:
        client.last_scan_eligible_count = 0
        logger.warning("LIVE_AUTO_SYMBOL_BLOCKED reason=allowed_symbols_empty scan skipped")
        return []
    exchange_info, tickers = await asyncio.gather(
        client.public_get("/fapi/v1/exchangeInfo"),
        client.public_get("/fapi/v1/ticker/24hr"),
    )
    occupied = {
        str(item.get("symbol"))
        for item in (
            snapshot.get("positions", [])
            + snapshot.get("open_orders", [])
            + snapshot.get("open_algo_orders", [])
        )
        if isinstance(item, dict) and item.get("symbol")
    }
    eligible_count = sum(
        1
        for item in exchange_info.get("symbols", [])
        if isinstance(item, dict)
        and item.get("status") == "TRADING"
        and instruments.crypto_perpetual(item)
        and item.get("symbol") in symbol_scope
    ) if isinstance(exchange_info, dict) else 0
    candidates = rank_market_tickers(exchange_info, tickers, excluded_symbols=occupied, allowed_symbols=set(symbol_scope))
    client.last_scan_eligible_count = eligible_count
    observation.emit("universe", tickers=tickers, selected=candidates, allowed_symbols=tuple(symbol_scope),
                     exchange_info=exchange_info, blocked_bases=tuple(BLOCKED_BASE_ASSETS),
                     occupied=tuple(occupied), minimum_volume=MIN_24H_QUOTE_VOLUME, minimum_move=MIN_24H_MOVE_PCT)
    return candidates


async def build_live_spec(
    client: BinanceLiveClient,
    order: LiveOrderRequest,
    policy: dict[str, Any],
    *,
    allowed_symbols: list[str] | None = None,
    check_results: list[dict[str, Any]] | None = None,
    manual_targets: bool = False,
) -> dict[str, Any]:
    settings = sanitize_execution_policy(policy)
    symbol = normalize_symbol(order.symbol)
    symbol_scope = allowed_symbols if allowed_symbols is not None else settings["allowed_symbols"]
    if symbol_scope and symbol not in symbol_scope:
        raise LiveExchangeError(f"{symbol} canlı izin listesinde değil.", http_status=422)
    if order.direction == "LONG" and not settings["allow_long"]:
        raise LiveExchangeError("Canlı LONG işlemleri risk politikasında kapalı.", http_status=422)
    if order.direction == "SHORT" and not settings["allow_short"]:
        raise LiveExchangeError("Canlı SHORT işlemleri risk politikasında kapalı.", http_status=422)
    if (not manual_targets and order.margin_usdt > settings["max_margin_per_trade"]) or order.leverage > settings["max_leverage"]:
        raise LiveExchangeError("Emir, kullanıcı risk limitindeki marjin veya kaldıraç tavanını aşıyor.", http_status=422)
    if order.order_type == "LIMIT" and order.limit_price is None:
        raise LiveExchangeError("Limit emir için fiyat zorunludur.", http_status=422)
    current, rules = await asyncio.gather(ticker_price(client, symbol), live_symbol_rules(client, symbol, order.order_type))
    raw_entry = Decimal(str(order.limit_price)) if order.order_type == "LIMIT" else current
    entry = round_tick(raw_entry, rules["tick"])
    no_targets = bool(order.no_targets)
    if no_targets and not manual_targets:
        raise LiveExchangeError("Hedefsiz emir yalnız manuel emirde açılabilir.", http_status=422)
    targets = [] if no_targets else [round_tick(Decimal(str(value)), rules["tick"]) for value in (order.tp1, order.tp2, order.tp3)]
    no_stop = bool(order.no_stop)
    if no_stop:
        if not manual_targets:
            raise LiveExchangeError("Stopsuz emir yalnız manuel emirde açılabilir.", http_status=422)
        # Stop yok: hedefler giriş fiyatının kâr tarafında ve sıralı olmalı; boyut marjin x kaldıraçtır.
        reference = entry if order.order_type == "LIMIT" else current
        long_side = order.direction == "LONG"
        if not no_targets:
            ordered = targets[0] <= targets[1] <= targets[2] if long_side else targets[0] >= targets[1] >= targets[2]
            profit_side = all((t > reference) if long_side else (t < reference) for t in targets)
            if not (ordered and profit_side):
                raise LiveExchangeError("Hedefler giriş fiyatının kâr tarafında ve sıralı olmalı.", http_status=422)
        stop = None
        notional_cap = Decimal(str(order.margin_usdt)) * Decimal(order.leverage)
        risk = {"margin_usdt": order.margin_usdt, "notional_usdt": float(notional_cap), "estimated_stop_loss_usdt": 0.0}
        record_live_entry_check(check_results, "risk_budget", True, "Stopsuz emir: Stop kaybı sınırı uygulanmaz (kullanıcı onayladı).", symbol=symbol)
    else:
        stop = round_tick(Decimal(str(order.stop_loss)), rules["tick"])
        if no_targets:
            reference = entry if order.order_type == "LIMIT" else current
            if (order.direction == "LONG" and not stop < reference) or (order.direction == "SHORT" and not stop > reference):
                raise LiveExchangeError("Stop, giriş fiyatının zarar tarafında olmalı.", http_status=422)
        else:
            validate_levels(order.direction, entry if order.order_type == "LIMIT" else current, stop, targets)
        try:
            risk = risk_sized_order(
                float(entry),
                float(stop),
                {**settings, "max_margin_per_trade": order.margin_usdt, "max_leverage": order.leverage},
                atr=order.atr,
                manual=manual_targets,
            )
        except ValueError as exc:
            raise LiveExchangeError(f"Canlı Stop riski geçersiz: {exc}", http_status=422) from exc
        if risk["estimated_stop_loss_usdt"] > settings["max_loss_per_trade"] + 1e-6:
            record_live_entry_check(check_results, "risk_budget", False, "Tahmini Stop kaybı işlem başına risk limitini aşıyor.", symbol=symbol)
            raise LiveExchangeError("Tahmini Stop kaybı işlem başına risk limitini aşıyor.", http_status=422, check_key="risk_budget")
        record_live_entry_check(check_results, "risk_budget", True, "Tahmini Stop kaybı işlem başına risk bütçesi içinde.", symbol=symbol)
    notional = Decimal(str(risk["notional_usdt"]))
    quantity = floor_step(notional / entry, rules["step"])
    if quantity < rules["min_qty"] or quantity * entry < rules["min_notional"]:
        record_live_entry_check(check_results, "minimum_quantity", False, "Hesaplanan miktar Binance minimum emir tutarını karşılamıyor.", symbol=symbol)
        raise LiveExchangeError("Hesaplanan miktar Binance minimum emir tutarını karşılamıyor.", http_status=422, check_key="minimum_quantity")
    record_live_entry_check(check_results, "minimum_quantity", True, "Miktar Binance LOT_SIZE ve minimum notional şartlarını karşılıyor.", symbol=symbol)
    if quantity > rules["max_qty"]:
        record_live_entry_check(check_results, "maximum_quantity", False, "Hesaplanan miktar Binance sembol üst sınırını aşıyor.", symbol=symbol)
        raise LiveExchangeError("Hesaplanan miktar Binance sembol üst sınırını aşıyor.", http_status=422, check_key="maximum_quantity")
    if no_targets:
        record_live_entry_check(check_results, "risk_reward", True, "Hedefsiz emir: net getiri eşiği uygulanmaz (kullanıcı onayladı).", symbol=symbol)
    else:
        tp1_move = abs(float(targets[0] - entry) / float(entry))
        gross = float(quantity * entry) * tp1_move
        costs = float(quantity * entry) * (settings["fee_bps_per_side"] + settings["slippage_bps_per_side"]) * 2 / 10_000
        if gross - costs < settings["minimum_net_reward_usdt"]:
            record_live_entry_check(check_results, "risk_reward", False, "TP1, ücret ve kayma sonrası minimum net getiri eşiğini karşılamıyor.", symbol=symbol)
            raise LiveExchangeError("TP1, ücret ve kayma sonrası minimum net getiri eşiğini karşılamıyor.", http_status=422, check_key="risk_reward")
        record_live_entry_check(check_results, "risk_reward", True, "TP1 maliyetlerden sonra minimum net getiri eşiğini karşılıyor.", symbol=symbol)
    tp2_on_exchange: bool | None = None
    manual_extra: dict[str, Any] = {}
    if manual_targets:
        # Manuel emir: hedef emirleri borsaya konamayacak kadar küçük pozisyon AÇILMAZ (eskiden açılıp
        # "TP korumasız" kalıyordu). Kurulumdaki kuralın aynısı: miktar >= min_qty ve tutar >= min_notional.
        tp1_fraction, tp2_fraction = MANUAL_TP_SPLITS.get(order.tp_split, MANUAL_TP_SPLITS["60-20-20"])
        manual_extra = {"tp1_fraction": decimal_text(tp1_fraction), "tp2_fraction": decimal_text(tp2_fraction)}
        if order.order_type == "LIMIT" and order.limit_expiry_minutes:
            # Süre Binance sunucu saatine göre hesaplanır (yerel saat kaymış olsa da emir doğru anda iptal olur).
            manual_extra["good_till_ms"] = live_server_time_ms(client) + int(order.limit_expiry_minutes) * 60_000
            manual_extra["limit_expiry_minutes"] = int(order.limit_expiry_minutes)
        targets_ok, tp2_on_exchange = (True, None) if no_targets else manual_target_sizes_ok(quantity, entry, rules, tp1_fraction, tp2_fraction)
        if not targets_ok:
            record_live_entry_check(check_results, "target_size", False, "TP1 emri Binance alt sınırının altında kalıyor.", symbol=symbol)
            raise LiveExchangeError(
                f"Pozisyon çok küçük: TP1 emri (pozisyonun %{int(tp1_fraction * 100)}'ı) Binance'in en düşük emir "
                f"tutarının ({decimal_text(rules['min_notional'])} USDT) altında kalıyor, hedef borsaya konamaz. "
                "Marjini veya kaldıracı artır.",
                http_status=422, check_key="target_size",
            )
        record_live_entry_check(check_results, "target_size", True, "Hedefsiz emir: hedef boyutu kontrolü gerekmiyor." if no_targets else "Hedef emirleri Binance alt sınırlarını karşılıyor.", symbol=symbol)
    return {
        "symbol": symbol,
        "direction": order.direction,
        "side": "BUY" if order.direction == "LONG" else "SELL",
        "close_side": "SELL" if order.direction == "LONG" else "BUY",
        "order_type": order.order_type,
        "margin_usdt": float(risk["margin_usdt"]),
        "leverage": order.leverage,
        "notional_usdt": float(quantity * entry),
        "quantity": decimal_text(quantity),
        "entry_price": decimal_text(entry),
        "stop_loss": decimal_text(stop) if stop is not None else None,
        **({"no_stop": True} if no_stop else {}),
        **({"no_targets": True} if no_targets else {}),
        "targets": [decimal_text(value) for value in targets],
        "step": rules["step"],
        "min_qty": rules["min_qty"],
        "min_notional": rules["min_notional"],
        "estimated_stop_loss_usdt": risk["estimated_stop_loss_usdt"],
        **({"tp2_on_exchange": tp2_on_exchange} if tp2_on_exchange is not None else {}),
        **manual_extra,
        **({"time_in_force": "GTD" if manual_extra.get("good_till_ms") else "GTC"} if order.order_type == "LIMIT" else {}),
    }


# Manuel işlem hedef dağılımı: varsayılan TP1 %60 (eskisiyle aynı), TP2 %20, TP3 kalan tamamı.
MANUAL_TP2_FRACTION = Decimal("0.20")
MANUAL_TP_SPLITS: dict[str, tuple[Decimal, Decimal]] = {
    "60-20-20": (Decimal("0.60"), Decimal("0.20")),
    "50-30-20": (Decimal("0.50"), Decimal("0.30")),
    "40-30-30": (Decimal("0.40"), Decimal("0.30")),
    "34-33-33": (Decimal("0.34"), Decimal("0.33")),
}


def plan_tp2_fraction(plan: dict[str, Any]) -> Decimal:
    """TP2'de kapanacak oran (yalnız manuel). Geçersizse varsayılan %20; TP1+TP2 her zaman 1'den küçük kalır."""
    try:
        value = Decimal(str(plan.get("tp2_fraction") if plan.get("tp2_fraction") is not None else MANUAL_TP2_FRACTION))
    except (ArithmeticError, ValueError):
        return MANUAL_TP2_FRACTION
    if not value.is_finite() or not Decimal("0") < value < Decimal("1") or plan_tp1_fraction(plan) + value >= 1:
        return MANUAL_TP2_FRACTION if plan_tp1_fraction(plan) + MANUAL_TP2_FRACTION < 1 else Decimal("0")
    return value


def manual_target_quantity_ok(quantity: Decimal, price: Decimal, rules: dict[str, Any]) -> bool:
    return quantity > 0 and quantity >= rules["min_qty"] and quantity * price >= rules["min_notional"]


def manual_target_sizes_ok(
    quantity: Decimal, price: Decimal, rules: dict[str, Any],
    tp1_fraction: Decimal = DEFAULT_TP1_FRACTION, tp2_fraction: Decimal = MANUAL_TP2_FRACTION,
) -> tuple[bool, bool]:
    """(TP1 borsaya konabilir mi, TP2 ayrı emir olarak konabilir mi). TP3 tüm kalanı kapattığı için miktar şartı yok."""
    tp1 = floor_step(quantity * tp1_fraction, rules["step"])
    tp2 = floor_step(quantity * tp2_fraction, rules["step"])
    return manual_target_quantity_ok(tp1, price, rules), manual_target_quantity_ok(tp2, price, rules)


def client_id_for(kind: str, intent_id: str) -> str:
    digest = hashlib.sha256(f"{kind}:{intent_id}".encode("utf-8")).hexdigest()[:22]
    return f"{LIVE_CLIENT_PREFIX}{kind[:5].upper()}_{digest}"[:36]


def compute_adoption_confirm_token(candidate_plan: dict[str, Any]) -> str:
    serialized = json.dumps(
        candidate_plan,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()


async def find_order(client: BinanceLiveClient, symbol: str, client_id: str) -> dict[str, Any] | None:
    try:
        payload = await client.signed("GET", "/fapi/v1/order", {"symbol": symbol, "origClientOrderId": client_id})
        rows = response_rows(payload)
        matches = [row for row in rows if isinstance(row, dict) and row.get("orderId")]
        if len(matches) > 1:
            raise LiveExchangeError("Birden fazla eşleşen canlı emir bulundu; sonuç belirsiz.", unknown_execution=True)
        return matches[0] if matches else None
    except LiveExchangeError as exc:
        if exc.exchange_code in {-2011, -2013}:
            return None
        raise


# Binance GTD kuralı: goodTillDate, gönderim anından en az 600 sn sonra olmalı. Gönderim gecikirse (yeniden deneme,
# kurtarma) kalan süre bu payın altına düşebilir; o durumda emir hiç gönderilmez.
GTD_MIN_LEAD_MS = 600_000 + 60_000


def live_server_time_ms(client: Any) -> int:
    """Binance sunucu saati tahmini (ms): yerel saat + istemcinin ölçtüğü saat farkı."""
    try:
        offset = int(getattr(client, "time_offset_ms", 0) or 0)
    except (TypeError, ValueError):
        offset = 0
    return int(time.time() * 1000) + offset


def limit_time_in_force(spec: dict[str, Any]) -> str | None:
    """LIMIT girişin süre tipi: süreli ise GTD, süresiz ise GTC. LIMIT değilse None."""
    if str(spec.get("order_type") or "").upper() != "LIMIT":
        return None
    return "GTD" if spec.get("good_till_ms") else "GTC"


def order_matches_spec(order: dict[str, Any], spec: dict[str, Any], client_id: str) -> bool:
    response_client_id = str(order.get("clientOrderId") or order.get("origClientOrderId") or "")
    if response_client_id != client_id:
        return False
    if str(order.get("symbol") or "").upper() != str(spec["symbol"]).upper():
        return False
    if str(order.get("side") or "").upper() != str(spec["side"]).upper():
        return False
    if str(order.get("positionSide") or "BOTH").upper() != (hedge_side(spec) or "BOTH"):
        return False
    if str(order.get("type") or "").upper() != str(spec["order_type"]).upper():
        return False
    # Süre tipi yalnız spec bunu açıkça söylüyorsa doğrulanır (yeni emirde build_live_spec yazar; plandan yeniden
    # kurulan eski specler süre bilgisi taşımıyorsa kontrol atlanır, eski davranış korunur).
    expected_tif = (str(spec.get("time_in_force") or "").upper() or ("GTD" if spec.get("good_till_ms") else None)) \
        if limit_time_in_force(spec) is not None else None
    reported_tif = str(order.get("timeInForce") or "").upper()
    if expected_tif is not None and reported_tif and reported_tif != expected_tif:
        return False  # aynı kimlikli ama farklı süre tipli emir bu plana ait sayılmaz
    if expected_tif == "GTD" and order.get("goodTillDate") not in (None, "", 0, "0"):
        try:
            if abs(int(order["goodTillDate"]) - int(spec["good_till_ms"])) > 1000:  # Binance saniyeye yuvarlayabilir
                return False
        except (TypeError, ValueError):
            return False
    try:
        return Decimal(str(order.get("origQty"))) == Decimal(str(spec["quantity"]))
    except (TypeError, ValueError, ArithmeticError):
        return False


async def cancel_pending_owned_limit_entries(client: BinanceLiveClient, state: dict[str, Any]) -> tuple[int, list[str]]:
    """Cancel only exact V25-owned pending LIMIT entry orders after disarm."""
    cancelled = 0
    unresolved: list[str] = []
    pending_statuses = {"NEW", "PARTIALLY_FILLED"}
    terminal_statuses = {"CANCELED", "EXPIRED", "REJECTED", "EXPIRED_IN_MATCH"}

    for plan in state.get("plans", {}).values():
        if not isinstance(plan, dict) or not live_plan_is_active(plan):
            continue
        if str(plan.get("order_type") or "").upper() != "LIMIT":
            continue
        client_id = str(plan.get("entry_client_order_id") or "")
        if not client_id.startswith(LIVE_CLIENT_PREFIX):
            continue
        symbol = normalize_symbol(str(plan.get("symbol") or ""))
        try:
            order = await find_order(client, symbol, client_id)
            if order is None:
                plan.update({"status": "İPTAL", "closed_at": now_iso(), "entry_cancellation_state": "NOT_FOUND"})
                add_event(state, "LIVE_ENTRY_CANCELLED", f"{symbol} disarm sırasında bekleyen giriş emri bulunamadı; plan geçersiz kılındı.", symbol=symbol, plan_id=plan.get("id"))
                continue

            status = str(order.get("status") or "").upper()
            if status in terminal_statuses:
                plan.update({"status": "İPTAL", "closed_at": now_iso(), "entry_cancellation_state": status})
                continue
            if status not in pending_statuses:
                continue

            spec = {
                "symbol": symbol,
                "side": "BUY" if str(plan.get("direction") or "").upper() == "LONG" else "SELL",
                "order_type": "LIMIT",
                "position_side": plan.get("position_side"),
                "quantity": str(plan.get("requested_quantity", plan.get("quantity")) or ""),
                **({"good_till_ms": plan["good_till_ms"]} if plan.get("good_till_ms") else {}),
            }
            if not order_matches_spec(order, spec, client_id):
                unresolved.append(f"{symbol}:{client_id[-8:]}")
                continue

            await client.signed("DELETE", "/fapi/v1/order", {"symbol": symbol, "orderId": order.get("orderId")})
            verification = await find_order(client, symbol, client_id)
            verification_status = str((verification or {}).get("status") or "").upper()
            if verification is not None and verification_status not in terminal_statuses:
                unresolved.append(f"{symbol}:{client_id[-8:]}")
                continue
            cancelled += 1
            plan.update({"entry_cancellation_state": "CANCELLED", "entry_cancelled_at": now_iso()})
            if status == "NEW":
                plan.update({"status": "İPTAL", "closed_at": now_iso()})
            add_event(state, "LIVE_ENTRY_CANCELLED", f"{symbol} bekleyen LIMIT giriş emri disarm sırasında iptal edildi.", symbol=symbol, plan_id=plan.get("id"))
        except LiveExchangeError as exc:
            if exc.exchange_code in {-2011, -2013}:
                cancelled += 1
                plan.update({"status": "İPTAL", "closed_at": now_iso(), "entry_cancellation_state": "NOT_FOUND"})
                continue
            unresolved.append(f"{symbol}:{client_id[-8:]}")

    return cancelled, unresolved


PENDING_ENTRY_STATUS = "DOLUM BEKLİYOR"


def _pending_entry_guard(state: dict[str, Any], plan: dict[str, Any] | None) -> dict[str, Any]:
    """Henüz dolmamış MANUEL LIMIT giriş planı üzerinde işlem yapılabilir mi?"""
    if not isinstance(plan, dict):
        raise ManualPlanActionError("Bekleyen emir planı bulunamadı.", http_status=404)
    if plan.get("source") != "MANUAL":
        raise ManualPlanActionError("Bu işlem yalnız manuel açılan emirlerde yapılabilir.", http_status=422)
    if str(plan.get("order_type") or "").upper() != "LIMIT":
        raise ManualPlanActionError("Yalnız bekleyen LIMIT giriş emirleri düzenlenebilir.", http_status=422)
    if str(plan.get("status") or "").upper() != PENDING_ENTRY_STATUS:
        raise ManualPlanActionError("Bu emir artık dolum beklemiyor (doldu, iptal oldu ya da süresi bitti).", http_status=409)
    if plan.get("mutation_policy") == "READ_ONLY_EXTERNAL" or plan.get("provenance_state") not in {"PROVISIONAL", "CONFIRMED"}:
        raise ManualPlanActionError("Plan sahipliği doğrulanmadı; emre dokunulmadı.", http_status=423)
    if live_execution_blocked(state):
        raise ManualPlanActionError("Canlı yürütme kilitli (acil durum veya uzlaştırma); önce kilidi çöz.", http_status=423)
    return plan


async def update_pending_entry(
    client: BinanceLiveClient,
    state: dict[str, Any],
    plan: dict[str, Any],
    *,
    stop_loss: float | None,
    targets: dict[int, float],
    profit_usdt: float | None,
) -> dict[str, Any]:
    """Dolum beklerken Stop/hedefleri günceller. Borsada henüz koruma emri yoktur; değişiklik plana yazılır ve
    emir dolunca koruma kurulumu bu değerlerle çalışır. `profit_usdt`: tüm pozisyon bu kâra ulaşınca çıkış
    (üç hedef aynı fiyata konur)."""
    _pending_entry_guard(state, plan)
    symbol, direction = plan["symbol"], plan["direction"]
    position = await live_plan_position(client, symbol)
    if position is not None:
        raise ManualPlanActionError("Emir doldu; artık açık pozisyonun korumasını düzenle.", http_status=409)
    if profit_usdt is not None and targets:
        raise ManualPlanActionError("Kâr tutarı ile hedef fiyatı birlikte verilemez.", http_status=422)
    try:
        entry = Decimal(str(plan["entry_price"]))
        quantity = Decimal(str(plan["quantity"]))
    except (KeyError, TypeError, ValueError, ArithmeticError) as exc:
        raise ManualPlanActionError("Plan fiyatı okunamadı; değişiklik yapılmadı.", http_status=503) from exc
    if not all(value.is_finite() and value > 0 for value in (entry, quantity)):
        raise ManualPlanActionError("Plan fiyatı geçersiz; değişiklik yapılmadı.", http_status=503)
    rules = await live_symbol_rules(client, symbol, "MARKET")
    long_side = direction == "LONG"

    new_stop = round_tick(Decimal(str(stop_loss)), rules["tick"]) if stop_loss is not None else None
    if new_stop is not None:
        if (long_side and new_stop >= entry) or (not long_side and new_stop <= entry):
            raise ManualPlanActionError("Stop, giriş fiyatının zarar tarafında olmalı.", http_status=422)
        loss_at_stop = quantity * abs(entry - new_stop)
        limit = Decimal(str(sanitize_execution_policy(state.get("policy") or {})["max_loss_per_trade"]))
        if loss_at_stop > limit and not plan_is_user_no_stop(plan):
            raise ManualPlanActionError(
                f"Yeni stopta zarar yaklaşık {decimal_text(loss_at_stop.quantize(Decimal('0.01')))} USDT olur; "
                f"işlem başı risk sınırın {decimal_text(limit)} USDT.", http_status=422)

    if plan.get("no_targets"):
        if targets or profit_usdt is not None:
            raise ManualPlanActionError("Bu emir hedefsiz açıldı; hedef eklenemez.", http_status=422)
        if new_stop is not None:
            plan["stop_loss"] = decimal_text(new_stop)
        plan["pending_edited_at"] = now_iso()
        return {"stop_loss": plan.get("stop_loss"), "targets": plan.get("targets"), "profit_target_usdt": plan.get("profit_target_usdt")}
    try:
        final_targets = [Decimal(str(value)) for value in plan.get("targets") or []]
    except (TypeError, ValueError, ArithmeticError) as exc:
        raise ManualPlanActionError("Plan hedefleri okunamadı; değişiklik yapılmadı.", http_status=409) from exc
    if len(final_targets) != 3:
        raise ManualPlanActionError("Plan hedefleri okunamadı; değişiklik yapılmadı.", http_status=409)
    if profit_usdt is not None:
        move = Decimal(str(profit_usdt)) / quantity
        goal = round_tick(entry + move if long_side else entry - move, rules["tick"])
        targets = {1: float(goal), 2: float(goal), 3: float(goal)}
    for index, price in targets.items():
        if index not in (1, 2, 3):
            raise ManualPlanActionError("Geçersiz hedef.", http_status=422)
        value = round_tick(Decimal(str(price)), rules["tick"])
        if (long_side and value <= entry) or (not long_side and value >= entry):
            raise ManualPlanActionError(f"TP{index}, giriş fiyatının kâr tarafında olmalı.", http_status=422)
        final_targets[index - 1] = value
    ordered = final_targets[0] <= final_targets[1] <= final_targets[2] if long_side else final_targets[0] >= final_targets[1] >= final_targets[2]
    if not ordered:
        raise ManualPlanActionError("Hedefler sırayla olmalı (TP1, TP2, TP3).", http_status=422)
    effective_stop = new_stop if new_stop is not None else Decimal(str(plan.get("stop_loss") or 0))
    if effective_stop > 0 and any((long_side and t <= effective_stop) or (not long_side and t >= effective_stop) for t in final_targets):
        raise ManualPlanActionError("Hedefler stopun kâr tarafında olmalı.", http_status=422)

    if new_stop is not None:
        plan["stop_loss"] = decimal_text(new_stop)
    if targets:
        plan["targets"] = [decimal_text(value) for value in final_targets]
        if profit_usdt is not None:
            plan["profit_target_usdt"] = decimal_text(Decimal(str(profit_usdt)))
        else:
            plan.pop("profit_target_usdt", None)
    plan["pending_edited_at"] = now_iso()
    return {"stop_loss": plan.get("stop_loss"), "targets": plan.get("targets"), "profit_target_usdt": plan.get("profit_target_usdt")}


async def cancel_pending_entry(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any]) -> dict[str, Any]:
    """Tek bir bekleyen manuel LIMIT girişini iptal eder; yalnız kesin doğrulanırsa plan İPTAL olur."""
    _pending_entry_guard(state, plan)
    symbol = normalize_symbol(str(plan.get("symbol") or ""))
    client_id = str(plan.get("entry_client_order_id") or "")
    if not client_id.startswith(LIVE_CLIENT_PREFIX):
        raise ManualPlanActionError("Emir kimliği doğrulanamadı; iptal edilmedi.", http_status=423)
    terminal = {"CANCELED", "EXPIRED", "REJECTED", "EXPIRED_IN_MATCH"}
    order = await find_order(client, symbol, client_id)
    if order is None:
        plan.update({"status": "İPTAL", "closed_at": now_iso(), "entry_cancellation_state": "NOT_FOUND"})
        return {"cancelled": True, "state": "NOT_FOUND"}
    status = str(order.get("status") or "").upper()
    if status in terminal:
        plan.update({"status": "İPTAL", "closed_at": now_iso(), "entry_cancellation_state": status})
        return {"cancelled": True, "state": status}
    if status != "NEW":
        raise ManualPlanActionError("Emir kısmen ya da tamamen doldu; iptal edilmedi. Pozisyonu yönet.", http_status=409)
    spec = {
        "symbol": symbol,
        "side": "BUY" if str(plan.get("direction") or "").upper() == "LONG" else "SELL",
        "order_type": "LIMIT",
        "position_side": plan.get("position_side"),
        "quantity": str(plan.get("requested_quantity", plan.get("quantity")) or ""),
        **({"good_till_ms": plan["good_till_ms"]} if plan.get("good_till_ms") else {}),
    }
    if not order_matches_spec(order, spec, client_id):
        raise ManualPlanActionError("Borsadaki emir bu planla eşleşmedi; iptal edilmedi.", http_status=409)
    await client.signed("DELETE", "/fapi/v1/order", {"symbol": symbol, "orderId": order.get("orderId")})
    verification = await find_order(client, symbol, client_id)
    verified_status = str((verification or {}).get("status") or "").upper()
    if verification is not None and verified_status not in terminal:
        raise ManualPlanActionError("İptal borsadan doğrulanamadı; birkaç saniye sonra tekrar dene.", http_status=503)
    plan.update({"status": "İPTAL", "closed_at": now_iso(), "entry_cancellation_state": "CANCELLED", "entry_cancelled_at": now_iso()})
    return {"cancelled": True, "state": "CANCELLED"}



async def reprice_pending_entry(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any], new_price: float) -> dict[str, Any]:
    """Hiç dolmamış manuel LIMIT girişin fiyatını Binance'te yerinde değiştirir (PUT /fapi/v1/order).

    Yalnız durum NEW iken; yeni fiyat stopun ve hedeflerin doğru tarafında olmalı, stopta zarar işlem başı sınırı aşamaz.
    Binance değişikliği reddederse emir olduğu gibi kalır; plan ancak borsadan okunan yeni fiyatla güncellenir."""
    _pending_entry_guard(state, plan)
    symbol = normalize_symbol(str(plan.get("symbol") or ""))
    direction = str(plan.get("direction") or "").upper()
    client_id = str(plan.get("entry_client_order_id") or "")
    if not client_id.startswith(LIVE_CLIENT_PREFIX):
        raise ManualPlanActionError("Emir kimliği doğrulanamadı; fiyat değiştirilmedi.", http_status=423)
    rules = await live_symbol_rules(client, symbol, "LIMIT")
    price = round_tick(Decimal(str(new_price)), rules["tick"])
    try:
        quantity = Decimal(str(plan.get("requested_quantity", plan.get("quantity"))))
        old_price = Decimal(str(plan.get("entry_price")))
    except (TypeError, ValueError, ArithmeticError) as exc:
        raise ManualPlanActionError("Emir bilgisi okunamadı; fiyat değiştirilmedi.", http_status=503) from exc
    if not price.is_finite() or price <= 0 or not quantity.is_finite() or quantity <= 0:
        raise ManualPlanActionError("Geçersiz fiyat.", http_status=422)
    if price == old_price:
        return {"changed": False, "limit_price": decimal_text(price)}
    long_side = direction == "LONG"
    stop = Decimal(str(plan["stop_loss"])) if plan.get("stop_loss") else None
    targets = [Decimal(str(value)) for value in plan.get("targets") or []]
    if stop is not None and ((long_side and stop >= price) or (not long_side and stop <= price)):
        raise ManualPlanActionError("Yeni fiyat stopun öbür tarafında olmalı.", http_status=422)
    if targets and ((long_side and targets[0] <= price) or (not long_side and targets[0] >= price)):
        raise ManualPlanActionError("Yeni fiyat ilk hedefin önünde kalmalı; önce hedefi taşı.", http_status=422)
    if stop is not None:
        limit = Decimal(str(sanitize_execution_policy(state.get("policy") or {})["max_loss_per_trade"]))
        loss = quantity * abs(price - stop)
        if loss > limit + Decimal("0.01"):
            raise ManualPlanActionError(f"Bu fiyatta stopta zarar yaklaşık {loss:.2f} USDT olur; işlem başı sınır {limit:.2f} USDT.", http_status=422)
    if quantity * price < rules["min_notional"]:
        raise ManualPlanActionError("Bu fiyatta emir Binance alt tutarının altında kalır.", http_status=422)
    order = await find_order(client, symbol, client_id)
    if order is None or str(order.get("status") or "").upper() != "NEW":
        raise ManualPlanActionError("Emir artık beklemede değil (doldu, kısmen doldu ya da iptal oldu); fiyat değiştirilmedi.", http_status=409)
    try:
        await client.signed("PUT", "/fapi/v1/order", {
            "symbol": symbol, "orderId": order.get("orderId"), "side": "BUY" if long_side else "SELL",
            "quantity": decimal_text(quantity), "price": decimal_text(price),
        })
    except LiveExchangeError as exc:
        if not exc.unknown_execution:
            raise ManualPlanActionError(f"Binance fiyat değişikliğini reddetti; emir olduğu gibi duruyor. {sanitized_exception_message(exc)}", http_status=409) from exc
    verified = await find_order(client, symbol, client_id)
    try:
        exchange_price = Decimal(str((verified or {}).get("price")))
    except (TypeError, ValueError, ArithmeticError):
        exchange_price = Decimal(0)
    if verified is None or not exchange_price.is_finite() or exchange_price <= 0:
        raise ManualPlanActionError("Değişiklik borsadan doğrulanamadı; birkaç saniye sonra emri kontrol et.", http_status=503)
    plan["entry_price"] = decimal_text(exchange_price)
    if verified.get("goodTillDate"):
        try:
            plan["good_till_ms"] = int(verified["goodTillDate"])
        except (TypeError, ValueError):
            pass
    plan["pending_edited_at"] = now_iso()
    add_event(state, "PENDING_ENTRY_REPRICED", f"{symbol} bekleyen limit emir {decimal_text(old_price)} → {decimal_text(exchange_price)}.", symbol=symbol, plan_id=plan.get("id"))
    return {"changed": exchange_price != old_price, "limit_price": decimal_text(exchange_price), "status": str(verified.get("status") or "")}


async def submit_entry(
    client: BinanceLiveClient,
    spec: dict[str, Any],
    client_id: str,
    *,
    test_only: bool,
    before_submit: Callable[[], None] | None = None,
    on_submission_started: Callable[[], None] | None = None,
) -> dict[str, Any]:
    params: dict[str, Any] = {
        "symbol": spec["symbol"], "side": spec["side"], "type": spec["order_type"],
        "quantity": spec["quantity"], "newClientOrderId": client_id, "newOrderRespType": "RESULT",
    }
    if spec["order_type"] == "LIMIT":
        # Süresiz LIMIT: GTC (iptal edilene kadar). Süreli LIMIT: GTD; Binance süre dolunca emri kendisi iptal eder.
        params.update({"price": spec["entry_price"], "timeInForce": limit_time_in_force(spec)})
        if spec.get("good_till_ms"):
            params["goodTillDate"] = int(spec["good_till_ms"])
    path = "/fapi/v1/order/test" if test_only else "/fapi/v1/order"
    if not test_only:
        existing = await find_order(client, spec["symbol"], client_id)
        if existing is not None:
            if not order_matches_spec(existing, spec, client_id):
                raise LiveExchangeError("İlişkisiz veya uyuşmayan canlı emir bulundu; sahiplenilmedi.", unknown_execution=True)
            if on_submission_started is not None:
                on_submission_started()
            return {**existing, "recovered": True}
    if spec.get("good_till_ms") and int(spec["good_till_ms"]) - live_server_time_ms(client) < GTD_MIN_LEAD_MS:
        raise LiveExchangeError(
            "LIMIT emrin süresi gönderimden önce doldu veya 11 dakikadan az kaldı; emir gönderilmedi.",
            http_status=409, check_key="limit_expiry",
        )
    if before_submit is not None:
        before_submit()
    if not test_only and on_submission_started is not None:
        on_submission_started()
    try:
        payload = await client.signed("POST", path, params)
        if not test_only and (not isinstance(payload, dict) or not payload.get("orderId")):
            raise LiveExchangeError("Canlı emir yanıtı eksik; emir sonucu belirsiz ve uzlaştırma gerekiyor.", unknown_execution=True)
    except LiveExchangeError as exc:
        if not test_only and exc.unknown_execution:
            for attempt, delay in enumerate((0, *ORDER_RECONCILIATION_DELAYS_SECONDS)):
                if delay:
                    await asyncio.sleep(delay)
                try:
                    recovered = await find_order(client, spec["symbol"], client_id)
                except LiveExchangeError:
                    raise exc
                if recovered is None:
                    if attempt < len(ORDER_RECONCILIATION_DELAYS_SECONDS):
                        continue
                    break
                if not order_matches_spec(recovered, spec, client_id):
                    raise LiveExchangeError("Uzlaştırılan canlı emir beklenen kimlik veya parametrelerle eşleşmedi.", unknown_execution=True) from exc
                return {**recovered, "recovered": True}
        raise
    if test_only:
        return payload if isinstance(payload, dict) else {}
    return payload


def normalize_open_algo_rows(payload: Any) -> list[dict[str, Any]]:
    return [{
        "symbol": row.get("symbol"),
        "algo_id": row.get("algoId"),
        "client_algo_id": row.get("clientAlgoId"),
        "side": row.get("side"),
        "type": row.get("orderType", row.get("type")),
        "status": row.get("algoStatus", row.get("status")),
        "trigger_price": row.get("triggerPrice", row.get("stopPrice")),
        "close_position": _truthy(row.get("closePosition")),
        "working_type": str(row.get("workingType") or "").upper(),
        "quantity": row.get("quantity"),
        "reduce_only": _truthy(row.get("reduceOnly")),
        "position_side": str(row.get("positionSide") or "BOTH").upper(),
    } for row in response_rows(payload)]


DEFAULT_MANUAL_SLIPPAGE_PCT = 0.1


def price_deviation_pct(direction: str, seen: float, reference: float) -> float:
    """Kullanıcı aleyhine sapma (%). Pozitif: fiyat kötüleşti (Long'da yükseldi, Short'ta düştü); negatif: lehine."""
    change = (reference - seen) / seen * 100.0
    return change if direction == "LONG" else -change


async def manual_price_guard(client: BinanceLiveClient, symbol: str, direction: str, seen_price: float | None,
                             max_slippage_pct: float | None) -> dict[str, Any] | None:
    """Manuel piyasa emri gönderilmeden hemen önce: ekranda görülen fiyat ile güncel alış/satış fiyatını karşılaştırır.

    Long güncel satıcı (ask), Short güncel alıcı (bid) fiyatından dolar. Fiyat kullanıcı aleyhine izin verilenden fazla
    kaymışsa emir Binance'e HİÇ gönderilmez (409, check_key=price_moved). Lehine sapma engellenmez.
    seen_price yoksa (eski istemci) kontrol yapılmaz ve None döner."""
    if seen_price is None:
        return None
    limit = DEFAULT_MANUAL_SLIPPAGE_PCT if max_slippage_pct is None else float(max_slippage_pct)
    payload = await client.public_get("/fapi/v1/ticker/bookTicker", {"symbol": symbol})
    try:
        bid, ask = float(payload.get("bidPrice", 0)), float(payload.get("askPrice", 0))
    except (TypeError, ValueError):
        bid = ask = 0.0
    if not (math.isfinite(bid) and math.isfinite(ask)) or bid <= 0 or ask <= 0 or ask < bid:
        raise LiveExchangeError("Güncel alış/satış fiyatı alınamadı; fiyat koruması doğrulanamadığı için emir gönderilmedi.",
                                http_status=503, check_key="price_moved")
    reference = ask if direction == "LONG" else bid
    deviation = price_deviation_pct(direction, float(seen_price), reference)
    if deviation > limit + 1e-9:
        raise LiveExchangeError(
            f"Fiyat değişti: gördüğün {seen_price:g}, şu an {reference:g} (%{deviation:.3f} aleyhine; izin verilen %{limit:g}). Emir gönderilmedi, tekrar dene.",
            http_status=409, check_key="price_moved")
    return {"reference": reference, "bid": bid, "ask": ask, "deviation_pct": round(deviation, 4), "max_slippage_pct": limit}


def fill_report(direction: str, seen_price: float | None, avg_price: float | None) -> dict[str, Any]:
    """Dolum sonrası özet: ortalama dolum fiyatı ve gördüğün fiyata göre kayma (%; pozitif = aleyhine)."""
    slippage = None
    if seen_price and avg_price and seen_price > 0 and avg_price > 0:
        slippage = round(price_deviation_pct(direction, float(seen_price), float(avg_price)), 4)
    return {"avg_price": avg_price, "seen_price": seen_price, "slippage_pct": slippage}


async def post_algo(client: BinanceLiveClient, params: dict[str, Any]) -> dict[str, Any]:
    try:
        payload = await client.signed("POST", "/fapi/v1/algoOrder", params)
        return payload if isinstance(payload, dict) else {}
    except LiveExchangeError as exc:
        if not exc.unknown_execution:
            raise
        for attempt, delay in enumerate((0, *ORDER_RECONCILIATION_DELAYS_SECONDS)):
            if delay:
                await asyncio.sleep(delay)
            try:
                rows = normalize_open_algo_rows(
                    await client.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": params["symbol"]}),
                )
            except LiveExchangeError:
                raise exc
            recovered = existing_entry_protection_algo(params, rows)
            if recovered is not None:
                return recovered
            if attempt == len(ORDER_RECONCILIATION_DELAYS_SECONDS):
                break
        raise


def close_fill_price(result: dict[str, Any] | None) -> float | None:
    """Piyasa kapanış emrinin ortalama dolum fiyatı (newOrderRespType=RESULT); dolmadıysa/okunamazsa None."""
    if not isinstance(result, dict):
        return None
    try:
        price = float(result.get("avgPrice") or 0)
        executed = float(result.get("executedQty") or 0)
    except (TypeError, ValueError):
        return None
    return price if price > 0 and executed > 0 else None


async def close_tracked_symbol(client: BinanceLiveClient, symbol: str, intent: str) -> dict[str, Any] | None:
    rows = response_rows(await client.signed("GET", "/fapi/v3/positionRisk", {"symbol": symbol}))
    row = next((item for item in rows if Decimal(str(item.get("positionAmt", "0"))) != 0), None)
    if row is None:
        return None
    amount = Decimal(str(row["positionAmt"]))
    client_id = client_id_for("CLOSE", intent)
    existing = await find_order(client, symbol, client_id)
    if existing is not None:
        if str(existing.get("status") or "").upper() in {"NEW", "PARTIALLY_FILLED"}:
            return existing
        # Aynı niyetle gönderilmiş eski emir dolmuş/iptal/red olmuş ama pozisyon hâlâ açık: eski emri geri döndürmek
        # pozisyonu açık bırakır. Yeni, benzersiz kimlikle yeniden kapatma emri gönderilir (miktar borsadan okundu).
        client_id = client_id_for("CLOSE", f"{intent}-retry-{int(time.time() * 1000)}")
    params = {
        "symbol": symbol, "side": "SELL" if amount > 0 else "BUY", "type": "MARKET",
        "quantity": decimal_text(abs(amount)), "reduceOnly": "true",
        "newClientOrderId": client_id, "newOrderRespType": "RESULT",
    }
    try:
        return await client.signed("POST", "/fapi/v1/order", params)
    except LiveExchangeError as exc:
        if exc.unknown_execution:
            recovered = await find_order(client, symbol, client_id)
            if recovered is not None:
                return recovered
        raise


MANUAL_CLOSE_LIMIT_WAIT_SECONDS = 1.5
MANUAL_CLOSE_LIMIT_POLL_SECONDS = 0.4


def _close_result(order: dict[str, Any], mode: str) -> dict[str, Any]:
    return {**order, "close_mode": mode}


async def close_symbol_limit_then_market(client: BinanceLiveClient, symbol: str, intent: str, limit_price: float | Decimal,
                                         wait_seconds: float = MANUAL_CLOSE_LIMIT_WAIT_SECONDS,
                                         poll_seconds: float = MANUAL_CLOSE_LIMIT_POLL_SECONDS) -> dict[str, Any] | None:
    """Manuel kapatma: önce kullanıcının gördüğü fiyattan reduce-only LIMIT; wait_seconds içinde dolmazsa iptal edilir,
    kalan miktar (borsadan yeniden okunur) reduce-only piyasa emriyle kapanır. Limit reddedilirse doğrudan piyasa.
    Sonuçta close_mode: LIMIT | LIMIT_SONRA_PIYASA | PIYASA. Pozisyon yoksa None."""
    rows = response_rows(await client.signed("GET", "/fapi/v3/positionRisk", {"symbol": symbol}))
    row = next((item for item in rows if Decimal(str(item.get("positionAmt", "0"))) != 0), None)
    if row is None:
        return None
    amount = Decimal(str(row["positionAmt"]))
    try:
        tick = (await live_symbol_rules(client, symbol, "LIMIT"))["tick"]
        price = (Decimal(str(limit_price)) / tick).to_integral_value(rounding=ROUND_HALF_UP) * tick
    except (LiveExchangeError, ArithmeticError, ValueError, KeyError):
        price = Decimal("0")
    if price <= 0:
        result = await close_tracked_symbol(client, symbol, intent)
        return _close_result(result, "PIYASA") if result else None
    client_id = client_id_for("CLOSE", f"{intent}-lmt-{int(time.time() * 1000)}")
    params = {
        "symbol": symbol, "side": "SELL" if amount > 0 else "BUY", "type": "LIMIT", "timeInForce": "GTC",
        "price": decimal_text(price), "quantity": decimal_text(abs(amount)), "reduceOnly": "true",
        "newClientOrderId": client_id, "newOrderRespType": "RESULT",
    }
    try:
        order = await client.signed("POST", "/fapi/v1/order", params)
    except LiveExchangeError as exc:
        if not exc.unknown_execution:
            # Borsa limit emri reddetti (fiyat aralığı vb.): hiçbir emir yok, doğrudan piyasadan kapat.
            result = await close_tracked_symbol(client, symbol, intent)
            return _close_result(result, "PIYASA") if result else None
        order = await find_order(client, symbol, client_id)
        if order is None:
            raise
    open_states = {"NEW", "PARTIALLY_FILLED"}
    status = str(order.get("status") or "").upper()
    deadline = time.monotonic() + max(0.0, wait_seconds)
    while status in open_states and time.monotonic() < deadline:
        await asyncio.sleep(poll_seconds)
        try:
            latest = await find_order(client, symbol, client_id)
        except LiveExchangeError:
            break
        if latest is not None:
            order = latest
            status = str(order.get("status") or "").upper()
    if status in open_states:
        try:
            await client.signed("DELETE", "/fapi/v1/order", {"symbol": symbol, "orderId": order.get("orderId")})
        except LiveExchangeError as exc:
            if exc.exchange_code != -2011:  # -2011: emir zaten dolmuş/iptal olmuş
                raise
        latest = await find_order(client, symbol, client_id)
        if latest is not None:
            order = latest
            status = str(order.get("status") or "").upper()
    if status == "FILLED":
        return _close_result(order, "LIMIT")
    remainder = await close_tracked_symbol(client, symbol, f"{intent}-mkt")
    try:
        limit_qty = Decimal(str(order.get("executedQty") or "0"))
        limit_avg = Decimal(str(order.get("avgPrice") or "0"))
    except ArithmeticError:
        limit_qty, limit_avg = Decimal("0"), Decimal("0")
    if remainder is None:
        return _close_result(order, "LIMIT") if limit_qty > 0 else None
    if limit_qty <= 0:
        return _close_result(remainder, "LIMIT_SONRA_PIYASA")
    try:
        market_qty = Decimal(str(remainder.get("executedQty") or "0"))
        market_avg = Decimal(str(remainder.get("avgPrice") or "0"))
    except ArithmeticError:
        market_qty, market_avg = Decimal("0"), Decimal("0")
    total = limit_qty + market_qty
    merged = {**remainder, "executedQty": decimal_text(total)}
    if total > 0 and limit_avg > 0 and market_avg > 0:
        merged["avgPrice"] = decimal_text((limit_qty * limit_avg + market_qty * market_avg) / total)
    return _close_result(merged, "LIMIT_SONRA_PIYASA")


async def close_manual_symbol(client: BinanceLiveClient, symbol: str, intent: str, limit_price: float | None) -> dict[str, Any] | None:
    # Manuel kapatma her zaman doğrudan piyasa emriyle yapılır. Önce limit deneyip 1,5 sn beklemek, fiyat ters giderken
    # limit dolmadığı için kapanışı geciktiriyor ve daha kötü fiyattan kapattırıyordu. limit_price yok sayılır.
    return await close_tracked_symbol(client, symbol, intent)


def _plan_symbol(state: dict[str, Any], plan_id: Any) -> str | None:
    """Plan bilinmiyorsa None döner; kilit o zaman eskisi gibi tümünü dışlar."""
    plan = state.get("plans", {}).get(plan_id) if isinstance(plan_id, str) else None
    symbol = str((plan or {}).get("symbol") or "").upper() if isinstance(plan, dict) else ""
    return symbol or None


async def refresh_snapshot_after_close(request: Request, state: dict[str, Any]) -> None:
    """Kapanıştan hemen sonra Binance hesabını yeniden okuyup ekran verisini günceller.

    Bunu yapmazsak kapanan pozisyon, 10 sn'lik uzlaştırma döngüsü gelene kadar listede görünür. Okuma başarısız ya da
    yavaşsa kapatma sonucu etkilenmez: hata yutulur, döngü yedek olarak sürer."""
    try:
        client = client_for(request.app, request)
        update_account_snapshot(state, await asyncio.wait_for(account_snapshot(client), timeout=3.0))
    except Exception as exc:  # noqa: BLE001 - yalnız görünüm tazeleme; kapatma zaten tamamlandı
        logger.info("LIVE_CLOSE_SNAPSHOT_REFRESH_SKIPPED reason=%s", type(exc).__name__)


EMERGENCY_VERIFY_ATTEMPTS = 3
EMERGENCY_VERIFY_DELAY_SECONDS = 1.0


async def verify_symbol_flat(client: BinanceLiveClient, symbol: str) -> bool | None:
    """Borsadan sembolün pozisyonunu okur: True = kapalı, False = hâlâ açık, None = okunamadı (kapandı sayılmaz)."""
    outcome: bool | None = None
    for attempt in range(EMERGENCY_VERIFY_ATTEMPTS):
        if attempt:
            await asyncio.sleep(EMERGENCY_VERIFY_DELAY_SECONDS)
        try:
            rows = response_rows(await client.signed("GET", "/fapi/v3/positionRisk", {"symbol": symbol}))
            amounts = [Decimal(str(item.get("positionAmt", "0"))) for item in rows if isinstance(item, dict)]
        except (LiveExchangeError, BinanceDemoError, ArithmeticError, ValueError):
            outcome = None
            continue
        if all(amount == 0 for amount in amounts):
            return True
        outcome = False
    return outcome


async def cancel_owned_algos_for_symbol(client: BinanceLiveClient, rows: list[dict[str, Any]], plan: dict[str, Any]) -> int:
    """Remove only V25-owned residual Stop/TP algos after a tracked position closes."""
    if not live_plan_can_mutate(plan):
        return 0
    cancelled = 0
    pending_ids: list[str] = []
    last_error: str | None = None
    retry_required = False
    plan["protection_cleanup_attempted_at"] = now_iso()
    for row in owned_protection_rows(plan, rows):
        algo_id = str(row["algo_id"])
        try:
            await client.signed(
                "DELETE", "/fapi/v1/algoOrder",
                {"symbol": plan["symbol"], "algoId": row["algo_id"]},
            )
            try:
                verification = await client.signed(
                    "GET", "/fapi/v1/openAlgoOrders", {"symbol": plan["symbol"]},
                )
                verification_quality = classify_algo_snapshot_payload(verification)
                verification_rows = response_rows(verification)
                still_present = any(
                    str(item.get("algoId") or item.get("algo_id") or "") == algo_id
                    for item in verification_rows
                )
                if verification_quality == "UNKNOWN":
                    pending_ids.append(algo_id)
                    last_error = "LIVE openAlgoOrders verification was unknown."
                elif still_present:
                    pending_ids.append(algo_id)
                    retry_required = True
            except LiveExchangeError as exc:
                pending_ids.append(algo_id)
                last_error = str(exc)[:240]
            cancelled += 1
        except LiveExchangeError as exc:
            # A simultaneously triggered/cancelled protection is already harmless;
            # the next reconciliation pass will verify the authoritative state.
            logger.warning(
                "cancel_owned_algos_for_symbol: DELETE failed for algoId=%s symbol=%s: %s",
                row["algo_id"], plan["symbol"], exc,
            )
            if exc.exchange_code not in {-2011, -2013}:
                pending_ids.append(algo_id)
                last_error = str(exc)[:240]
    plan["protection_cleanup_pending_ids"] = pending_ids
    plan["protection_cleanup_last_error"] = last_error
    plan["protection_cleanup_state"] = "UNKNOWN" if last_error else "RETRY_REQUIRED" if retry_required else "CLEAN"
    return cancelled


def entry_remainder_needs_settlement(plan: dict[str, Any]) -> bool:
    if plan.get("source") == "external_adoption" or plan.get("mutation_policy") == "READ_ONLY_EXTERNAL":
        return False
    if plan.get("entry_remainder_pending") or plan.get("entry_order_status") in {"NEW", "PARTIALLY_FILLED"}:
        return True
    if plan.get("entry_cancellation_state") in {"CANCELLED", "FILLED", "EXPIRED", "REJECTED", "EXPIRED_IN_MATCH"}:
        return False
    return Decimal(str(plan["quantity"])) < Decimal(str(plan.get("requested_quantity", plan["quantity"])))


async def settle_live_entry_remainder(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any]) -> None:
    symbol = plan["symbol"]
    client_id = str(plan.get("entry_client_order_id") or "")
    spec = {
        "symbol": symbol,
        "side": "BUY" if plan["direction"] == "LONG" else "SELL",
        "order_type": plan["order_type"],
        "position_side": plan.get("position_side"),
        "quantity": plan.get("requested_quantity", plan["quantity"]),
        **({"good_till_ms": plan["good_till_ms"]} if plan.get("good_till_ms") else {}),
    }

    def matches(order: dict[str, Any] | None) -> bool:
        return bool(
            client_id.startswith(LIVE_CLIENT_PREFIX)
            and order is not None
            and str(order.get("orderId")) == str(plan.get("entry_order_id"))
            and order_matches_spec(order, spec, client_id)
        )

    order = await find_order(client, symbol, client_id)
    if not matches(order):
        raise LiveExchangeError("Kısmi giriş emrinin exact sahipliği doğrulanamadı; kalan miktar iptal edilmedi.", unknown_execution=True)
    status = str((order or {}).get("status") or "").upper()
    if status in {"NEW", "PARTIALLY_FILLED"}:
        try:
            await client.signed("DELETE", "/fapi/v1/order", {"symbol": symbol, "orderId": plan["entry_order_id"]})
        except LiveExchangeError as exc:
            if exc.exchange_code not in {-2011, -2013}:
                raise
        order = await find_order(client, symbol, client_id)
        if not matches(order):
            raise LiveExchangeError("Giriş iptali sonrası exact emir kimliği doğrulanamadı.", unknown_execution=True)
        status = str((order or {}).get("status") or "").upper()
    if status not in {"FILLED", "CANCELED", "EXPIRED", "REJECTED", "EXPIRED_IN_MATCH"}:
        raise LiveExchangeError("Giriş emrinin kalan miktarı hâlâ açık veya belirsiz.", unknown_execution=True)
    plan.update({
        "entry_order_status": status,
        "entry_cancellation_state": "CANCELLED" if status == "CANCELED" else status,
        "entry_cancelled_at": now_iso() if status == "CANCELED" else plan.get("entry_cancelled_at"),
    })
    add_event(state, "LIVE_ENTRY_REMAINDER_SETTLED", f"{symbol} giriş emri {status}; son dolum miktarı yeniden doğrulanıyor.", symbol=symbol, plan_id=plan.get("id"), entry_status=status)
    persist_state(state)


def record_entry_remainder_uncertain(state: dict[str, Any], plan: dict[str, Any], exc: LiveExchangeError) -> None:
    symbol = plan["symbol"]
    plan["entry_remainder_pending"] = True
    plan["entry_cancellation_state"] = "UNKNOWN"
    plan["last_error"] = sanitized_exception_message(exc)
    state["reconciliation_required"] = True
    lock_live_execution(state, "LIVE_ENTRY_REMAINDER_UNKNOWN", unknown=True, symbol=symbol)
    add_event(state, "LIVE_ENTRY_REMAINDER_UNCERTAIN", f"{symbol} giriş kalanının iptali/doğrulaması tamamlanamadı; yeni girişler kilitlendi.", symbol=symbol, plan_id=plan.get("id"), exchange_code=exc.exchange_code, reason=plan["last_error"])
    persist_state(state)


async def live_plan_position(client: BinanceLiveClient, symbol: str) -> dict[str, Any] | None:
    positions = response_rows(await client.signed("GET", "/fapi/v3/positionRisk", {"symbol": symbol}))
    live_positions = [item for item in positions if Decimal(str(item.get("positionAmt", "0"))) != 0]
    if len(live_positions) != 1:
        return None
    position = live_positions[0]
    amount = Decimal(str(position["positionAmt"]))
    return {
        "symbol": str(position.get("symbol") or "").upper(),
        "direction": "LONG" if amount > 0 else "SHORT",
        "quantity": decimal_text(abs(amount)),
        "mark_price": position.get("markPrice"),
        "entry_price": position.get("entryPrice"),
        "leverage": position.get("leverage"),
    }


async def confirmed_settled_position(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any]) -> dict[str, Any]:
    position = await live_plan_position(client, plan["symbol"])
    if position is None or not confirm_live_plan_provenance(plan, position):
        plan["provenance_state"] = "BROKEN"
        plan["protection_state"] = "UNKNOWN"
        add_event(state, "OWNERSHIP_UNCERTAIN", f"{plan['symbol']} giriş iptali sonrası miktar veya pozisyon kimliği eşleşmedi.", symbol=plan["symbol"], plan_id=plan.get("id"), failures=provenance_failure_details(plan, position))
        raise LiveExchangeError("Giriş iptali sonrası canlı pozisyon sahipliği doğrulanamadı.", unknown_execution=True)
    return position


def existing_entry_protection_algo(
    params: dict[str, Any],
    existing_algos: list[dict[str, Any]] | None,
) -> dict[str, Any] | None:
    matches = [
        row for row in existing_algos or []
        if row.get("client_algo_id") == params["clientAlgoId"]
    ]
    if not matches:
        return None
    row = matches[0]
    try:
        exact = (
            len(matches) == 1
            and row.get("symbol") == params["symbol"]
            and row.get("side") == params["side"]
            and row.get("type") == params["type"]
            and row.get("status") in {"NEW", "WORKING", "PENDING_NEW", "PARTIALLY_FILLED"}
            and protection_trigger_price(row) == Decimal(str(params["triggerPrice"]))
            and _truthy(row.get("close_position", row.get("closePosition"))) == _truthy(params.get("closePosition"))
            and str(row.get("working_type") or row.get("workingType") or "").upper() == str(params.get("workingType") or "").upper()
            and ("quantity" not in params or Decimal(str(row.get("quantity"))) == Decimal(str(params["quantity"])))
            and ("reduceOnly" not in params or _truthy(row.get("reduce_only", row.get("reduceOnly"))) == _truthy(params["reduceOnly"]))
            and bool(row.get("algo_id"))
        )
    except (TypeError, ValueError, ArithmeticError) as exc:
        raise LiveExchangeError("Mevcut giriş korumasının parametreleri okunamadı.", unknown_execution=True) from exc
    if not exact:
        raise LiveExchangeError("Mevcut giriş koruması exact parametrelerle eşleşmiyor.", unknown_execution=True)
    return {"algoId": row["algo_id"]}


async def post_entry_protection_algo(
    client: BinanceLiveClient,
    params: dict[str, Any],
    existing_algos: list[dict[str, Any]] | None,
) -> dict[str, Any]:
    existing = existing_entry_protection_algo(params, existing_algos)
    return existing if existing is not None else await post_algo(client, params)


async def install_verified_stop(
    client: BinanceLiveClient,
    state: dict[str, Any],
    plan: dict[str, Any],
    params: dict[str, Any],
    existing_algos: list[dict[str, Any]] | None,
) -> dict[str, Any]:
    may_exist = False
    can_submit = True
    last_error = LiveExchangeError("Stop aktif emir kaydında doğrulanamadı.", unknown_execution=True)
    for attempt in range(1, STOP_INSTALL_MAX_ATTEMPTS + 1):
        plan["stop_install_attempts"] = attempt
        persist_state(state)
        if can_submit:
            try:
                await post_entry_protection_algo(client, params, existing_algos)
                may_exist = True
            except LiveExchangeError as exc:
                last_error = exc
                may_exist = exc.unknown_execution
        try:
            payload = await client.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": params["symbol"]})
            if classify_algo_snapshot_payload(payload) == "UNKNOWN":
                raise LiveExchangeError("Stop doğrulama snapshot'ı belirsiz.", unknown_execution=True)
            rows = normalize_open_algo_rows(payload)
            verified = existing_entry_protection_algo(params, rows)
            if verified is not None:
                try:
                    algo_id = int(verified["algoId"])
                except (TypeError, ValueError, ArithmeticError) as exc:
                    raise LiveExchangeError("Stop doğrulama kimliği okunamadı.", unknown_execution=True) from exc
                if algo_id <= 0:
                    raise LiveExchangeError("Stop doğrulama kimliği geçersiz.", unknown_execution=True)
                plan["stop_algo_id"] = algo_id
                plan["stop_verified_at"] = now_iso()
                persist_state(state)
                return verified
            can_submit = not may_exist
        except LiveExchangeError as exc:
            last_error = exc
            can_submit = False
        safe_message = sanitized_exception_message(last_error)
        logger.warning("LIVE Stop not verified symbol=%s attempt=%s/%s error=%s", params["symbol"], attempt, STOP_INSTALL_MAX_ATTEMPTS, safe_message)
        add_event(state, "LIVE_STOP_VERIFICATION_RETRY", f"{params['symbol']} Stop doğrulanamadı; sınırlı yeniden deneme.", symbol=params["symbol"], attempt=attempt, maximum_attempts=STOP_INSTALL_MAX_ATTEMPTS, reason=safe_message)
        if attempt < STOP_INSTALL_MAX_ATTEMPTS:
            delay = STOP_RETRY_BASE_SECONDS * attempt
            await asyncio.sleep(rate_limit_backoff_seconds(last_error, delay) if isinstance(last_error, LiveRateLimitError) else delay)
    raise LiveExchangeError("Stop sınırlı denemeler sonunda doğrulanamadı.", exchange_code=last_error.exchange_code, unknown_execution=True) from last_error


async def manual_breakeven_after_tp1(
    client: BinanceLiveClient,
    state: dict[str, Any],
    plan: dict[str, Any],
    position: dict[str, Any],
    open_algos: list[dict[str, Any]],
) -> bool:
    """Manual plans only: after the TP1 order really filled, move the stop to entry.

    Original V2 and any non-MANUAL plan are never touched. The old stop is cancelled only
    after TP1 execution is proven; if the new stop cannot be verified the remainder is
    closed reduce-only, so the position is never left without a stop.
    """
    if plan.get("source") != "MANUAL" or plan.get("breakeven_done") or not plan.get("tp12_algo_id"):
        return False
    if plan.get("protection_state") != "MATCHED" or not plan.get("stop_algo_id"):
        return False
    ids = {int(row.get("algo_id", row.get("algoId", 0)) or 0) for row in open_algos if isinstance(row, dict)}
    if int(plan["tp12_algo_id"]) in ids:
        return False
    symbol = plan["symbol"]
    direction = plan["direction"]
    try:
        quantity = Decimal(str(position["quantity"]))
        original_quantity = Decimal(str(plan["quantity"]))
        entry = Decimal(str(position["entry_price"]))
        mark = Decimal(str(position["mark_price"]))
    except (KeyError, TypeError, ValueError, ArithmeticError):
        return False
    if not all(v.is_finite() and v > 0 for v in (quantity, original_quantity, entry, mark)) or quantity >= original_quantity:
        return False
    native = await client.signed("GET", "/fapi/v1/algoOrder", {"algoId": plan["tp12_algo_id"]})
    actual = int((native or {}).get("actualOrderId") or 0) if isinstance(native, dict) else 0
    if actual <= 0:
        return False
    order = await client.signed("GET", "/fapi/v1/order", {"symbol": symbol, "orderId": actual})
    if not isinstance(order, dict) or order.get("status") != "FILLED" or not _truthy(order.get("reduceOnly")) \
            or order.get("symbol") != symbol:
        return False
    rules = await live_symbol_rules(client, symbol, "MARKET")
    breakeven = round_tick(entry, rules["tick"])
    try:
        current_stop = Decimal(str(plan["stop_loss"]))
    except (KeyError, TypeError, ValueError, ArithmeticError):
        current_stop = None
    if current_stop is not None and current_stop.is_finite() and (
        (direction == "LONG" and current_stop >= breakeven) or (direction == "SHORT" and current_stop <= breakeven)
    ):
        # Kullanıcı stopu zaten girişe ya da kâr tarafına taşımış: başa çekme stopu KÖTÜLEŞTİRMEZ, dokunulmaz.
        plan["breakeven_done"] = True
        plan["breakeven_at"] = now_iso()
        persist_state(state)
        return False
    # Miktar çapraz doğrulaması: TP1'in gerçekleşen miktarı borsadan okunur ve kalan pozisyonla uyuşmalıdır.
    # Kalan, (ilk miktar − TP1 dolumu) değerinden büyükse TP1 dolumu pozisyona yansımamıştır; stop dokunulmadan beklenir.
    try:
        executed = Decimal(str(order.get("executedQty")))
    except (TypeError, ValueError, ArithmeticError):
        return False
    if not executed.is_finite() or executed <= 0 or quantity > original_quantity - executed + Decimal(str(rules["step"])):
        return False
    if (direction == "LONG" and mark <= breakeven) or (direction == "SHORT" and mark >= breakeven):
        return False  # a stop at entry would trigger immediately; try again later
    old_stop = plan["stop_loss"]
    bridge_id = await _install_stop_bridge(client, state, plan, quantity, old_stop, "BE")  # eski stop silinirken pozisyon açıkta kalmasın
    await client.signed("DELETE", "/fapi/v1/algoOrder", {"symbol": symbol, "algoId": plan["stop_algo_id"]})
    plan.update(stop_loss=decimal_text(breakeven), stop_client_id=client_id_for("SLBE", plan["intent_id"]),
                stop_algo_id=None, breakeven_started_at=now_iso(), previous_stop_loss=old_stop)
    persist_state(state)
    params = {"algoType": "CONDITIONAL", "symbol": symbol, "side": "SELL" if direction == "LONG" else "BUY",
              "workingType": "MARK_PRICE", "priceProtect": "TRUE", "type": "STOP_MARKET",
              "triggerPrice": plan["stop_loss"], "closePosition": "true", "clientAlgoId": plan["stop_client_id"]}
    try:
        result = await install_verified_stop(client, state, plan, params, None)
        plan["stop_algo_id"] = int(result["algoId"])
        await _drop_stop_bridge(client, state, plan, bridge_id)
    except LiveExchangeError as exc:
        add_event(state, "BREAKEVEN_FAIL", f"{symbol} TP1 sonrası stop girişe çekilemedi; kalan pozisyon reduce-only kapatılıyor.", symbol=symbol)
        close_intent = f"breakeven-{plan['id']}"
        close_ids = plan.setdefault("close_client_order_ids", [])
        close_id = client_id_for("CLOSE", close_intent)
        if close_id not in close_ids:
            close_ids.append(close_id)
        plan["status"] = "GÜVENLİK KAPATMASI · DOĞRULAMA BEKLİYOR"
        plan["last_error"] = sanitized_exception_message(exc)
        persist_state(state)
        await close_tracked_symbol(client, symbol, close_intent)
        return True
    plan["breakeven_done"] = True
    plan["breakeven_at"] = now_iso()
    add_event(state, "BREAKEVEN_STOP", f"{symbol} TP1 doldu; stop giriş fiyatına ({plan['stop_loss']}) çekildi.", symbol=symbol, plan_id=plan.get("id"))
    persist_state(state)
    return True


MANUAL_FILL_RISK_TOLERANCE = Decimal("1.5")


class ManualPlanActionError(Exception):
    """Manuel pozisyon işlemi reddedildi/başarısız; mesaj kullanıcıya gösterilir."""

    def __init__(self, message: str, *, http_status: int = 409) -> None:
        super().__init__(message)
        self.http_status = http_status


# Kâr hedefleri (TP) son işlem fiyatıyla tetiklenir: grafikte fiyat hedefe değdiği an kapanır (işaret fiyatı geriden gelir).
# Stop emirleri iğne (fitil) hareketlerinde boşa çalışmasın diye İŞARET fiyatıyla kalır.
TARGET_WORKING_TYPE = "CONTRACT_PRICE"
MANUAL_TARGET_KEYS = ("TP12", "TP2", "TP3")  # sırasıyla TP1, TP2, TP3 borsa emri kimlik türleri


def _manual_plan_guard(state: dict[str, Any], plan: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(plan, dict):
        raise ManualPlanActionError("Takip edilen canlı plan bulunamadı.", http_status=404)
    if plan.get("source") != "MANUAL":
        raise ManualPlanActionError("Bu işlem yalnız manuel açılan pozisyonlarda yapılabilir.", http_status=422)
    if not live_plan_can_mutate(plan):
        raise ManualPlanActionError("Plan sahipliği doğrulanmadı; pozisyona dokunulmadı.", http_status=423)
    if plan.get("protection_state") != "MATCHED" or (not plan.get("stop_algo_id") and not plan_is_user_no_stop(plan)):
        raise ManualPlanActionError("Stop henüz doğrulanmadı; birkaç saniye sonra tekrar dene.", http_status=423)
    if live_execution_blocked(state):
        raise ManualPlanActionError("Canlı yürütme kilitli (acil durum veya uzlaştırma); önce kilidi çöz.", http_status=423)
    return plan


async def _open_algo_rows(client: BinanceLiveClient, symbol: str) -> list[dict[str, Any]]:
    payload = await client.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": symbol})
    if classify_algo_snapshot_payload(payload) == "UNKNOWN":
        raise ManualPlanActionError("Borsadaki açık koruma emirleri okunamadı; değişiklik yapılmadı.", http_status=503)
    return normalize_open_algo_rows(payload)


def _row_for_client(rows: list[dict[str, Any]], client_id: str) -> dict[str, Any] | None:
    matches = [row for row in rows if str(row.get("client_algo_id") or "") == client_id
               and str(row.get("status") or "").upper() in {"NEW", "WORKING", "PENDING_NEW"}]
    return matches[0] if len(matches) == 1 else None


async def _delete_algo_verified(client: BinanceLiveClient, symbol: str, algo_id: Any) -> bool:
    try:
        await client.signed("DELETE", "/fapi/v1/algoOrder", {"symbol": symbol, "algoId": algo_id})
    except LiveExchangeError:
        pass  # sonuç aşağıda borsadan doğrulanır
    rows = await _open_algo_rows(client, symbol)
    return not any(str(row.get("algo_id") or "") == str(algo_id) for row in rows)


async def manual_update_protection(
    client: BinanceLiveClient,
    state: dict[str, Any],
    plan: dict[str, Any],
    *,
    stop_loss: float | None,
    targets: dict[int, float],
    tighten_only: bool = False,
) -> dict[str, Any]:
    """Manuel pozisyonda Stop ve/veya açık hedefleri değiştirir.

    Stop: yeni stop doğrulanmadan plan "korumalı" sayılmaz. Binance aynı yönde iki tam-kapatma stopuna izin
    vermediği için eski stop önce silinir ve silindiği borsadan DOĞRULANIR; yeni stop kurulamazsa eski stop geri
    kurulur, o da kurulamazsa pozisyon reduce-only kapatılır (asla stopsuz bırakılmaz).
    Hedefler: yalnız borsada hâlâ açık olan hedef değiştirilebilir; aynı kimlik ve miktarla yeni fiyata taşınır,
    olmazsa eski fiyata geri konur. Hedef sorunları Stop'u ve pozisyonu etkilemez.
    """
    _manual_plan_guard(state, plan)
    symbol, direction = plan["symbol"], plan["direction"]
    position = await live_plan_position(client, symbol)
    if position is None or position["direction"] != direction:
        raise ManualPlanActionError("Borsada bu plana ait açık pozisyon doğrulanamadı.", http_status=409)
    try:
        mark = Decimal(str(position["mark_price"]))
        entry = Decimal(str(position["entry_price"]))
        quantity = Decimal(str(position["quantity"]))
    except (KeyError, TypeError, ValueError, ArithmeticError) as exc:
        raise ManualPlanActionError("Pozisyon fiyatı okunamadı; değişiklik yapılmadı.", http_status=503) from exc
    if not all(value.is_finite() and value > 0 for value in (mark, entry, quantity)):
        raise ManualPlanActionError("Pozisyon fiyatı geçersiz; değişiklik yapılmadı.", http_status=503)
    rules = await live_symbol_rules(client, symbol, "MARKET")
    long_side = direction == "LONG"
    result: dict[str, Any] = {"stop": None, "targets": {}}

    new_stop = round_tick(Decimal(str(stop_loss)), rules["tick"]) if stop_loss is not None else None
    if new_stop is not None:
        if (long_side and new_stop >= mark) or (not long_side and new_stop <= mark):
            raise ManualPlanActionError("Yeni stop, güncel fiyatın zarar tarafında olmalı (yoksa hemen tetiklenir).", http_status=422)
        if tighten_only and plan.get("stop_loss") and ((long_side and new_stop <= Decimal(str(plan["stop_loss"]))) or (not long_side and new_stop >= Decimal(str(plan["stop_loss"])))):
            raise ManualPlanActionError("Stop yalnız sıkılaştırılabilir.", http_status=422)
        loss_at_stop = quantity * ((entry - new_stop) if long_side else (new_stop - entry))
        limit = Decimal(str(sanitize_execution_policy(state.get("policy") or {})["max_loss_per_trade"]))
        if loss_at_stop > limit and not tighten_only and not plan_is_user_no_stop(plan):
            raise ManualPlanActionError(
                f"Yeni stopta zarar yaklaşık {decimal_text(loss_at_stop.quantize(Decimal('0.01')))} USDT olur; "
                f"işlem başı risk sınırın {decimal_text(limit)} USDT. Stopu uzaklaştırarak riski büyütemezsin.",
                http_status=422,
            )

    if plan.get("no_targets"):
        if targets:
            raise ManualPlanActionError("Bu pozisyon hedefsiz açıldı; hedef eklenemez.", http_status=422)
        current_targets: list[Decimal] = []
    else:
        current_targets = [Decimal(str(value)) for value in plan.get("targets") or []]
        if len(current_targets) != 3:
            raise ManualPlanActionError("Plan hedefleri okunamadı; değişiklik yapılmadı.", http_status=409)
    final_targets = list(current_targets)
    rows = await _open_algo_rows(client, symbol)
    target_rows: dict[int, dict[str, Any]] = {}
    for index, price in targets.items():
        if index not in (1, 2, 3):
            raise ManualPlanActionError("Geçersiz hedef.", http_status=422)
        row = _row_for_client(rows, client_id_for(MANUAL_TARGET_KEYS[index - 1], plan["intent_id"]))
        if row is None:
            raise ManualPlanActionError(f"TP{index} borsada açık değil (gerçekleşmiş ya da hiç konmamış); değiştirilemez.", http_status=409)
        value = round_tick(Decimal(str(price)), rules["tick"])
        if (long_side and value <= mark) or (not long_side and value >= mark):
            raise ManualPlanActionError(f"TP{index}, güncel fiyatın kâr tarafında olmalı.", http_status=422)
        final_targets[index - 1] = value
        target_rows[index] = row
    ordered = True if not final_targets else final_targets[0] <= final_targets[1] <= final_targets[2] if long_side else final_targets[0] >= final_targets[1] >= final_targets[2]
    if not ordered:
        raise ManualPlanActionError("Hedefler sırayla olmalı (TP1, TP2, TP3).", http_status=422)
    if new_stop is not None and not tighten_only and any(
        (long_side and target <= new_stop) or (not long_side and target >= new_stop) for target in final_targets
    ):
        raise ManualPlanActionError("Stop, hedeflerin öbür tarafında olmalı.", http_status=422)

    if new_stop is not None and plan_is_user_no_stop(plan):
        result["stop"] = await _add_manual_stop(client, state, plan, new_stop)
    elif new_stop is not None and new_stop != Decimal(str(plan["stop_loss"])):
        result["stop"] = await _replace_manual_stop(client, state, plan, new_stop, quantity=quantity)

    for index, row in target_rows.items():
        key = MANUAL_TARGET_KEYS[index - 1]
        old_price = current_targets[index - 1]
        new_price = final_targets[index - 1]
        if new_price == old_price:
            continue
        common = {"algoType": "CONDITIONAL", "symbol": symbol, "side": "SELL" if long_side else "BUY",
                  "workingType": TARGET_WORKING_TYPE, "priceProtect": "TRUE", "type": "TAKE_PROFIT_MARKET",
                  "clientAlgoId": client_id_for(key, plan["intent_id"])}
        if key == "TP3":
            common["closePosition"] = "true"
        else:
            common.update({"quantity": str(row.get("quantity")), "reduceOnly": "true"})
        if not await _delete_algo_verified(client, symbol, row["algo_id"]):
            result["targets"][f"TP{index}"] = "UNCHANGED"
            continue
        status = "MOVED"
        try:
            placed = await post_algo(client, {**common, "triggerPrice": decimal_text(new_price)})
        except LiveExchangeError:
            placed, status = None, "RESTORED"
            try:
                placed = await post_algo(client, {**common, "triggerPrice": decimal_text(old_price)})
            except LiveExchangeError:
                placed, status = None, "MISSING"
        algo_id = int((placed or {}).get("algoId") or 0)
        if status == "MOVED":
            targets_now = list(plan["targets"])
            targets_now[index - 1] = decimal_text(new_price)
            plan["targets"] = targets_now
        if key == "TP12" and algo_id:
            plan["tp12_algo_id"] = algo_id
        if key == "TP2" and algo_id:
            plan["tp2_algo_id"] = algo_id
        if status == "MISSING":
            add_event(state, "MANUAL_TARGET_MISSING", f"{symbol} TP{index} yeniden konamadı; bu pay Stop veya sonraki hedefle kapanır.", symbol=symbol, plan_id=plan.get("id"))
        result["targets"][f"TP{index}"] = status
    add_event(state, "MANUAL_PROTECTION_UPDATED", f"{symbol} manuel koruma güncellendi.", symbol=symbol, plan_id=plan.get("id"),
              stop=result["stop"], targets=result["targets"])
    persist_state(state)
    return result


async def manual_remove_target(
    client: BinanceLiveClient,
    state: dict[str, Any],
    plan: dict[str, Any],
    *,
    index: int,
) -> dict[str, Any]:
    """Manuel pozisyonda açık bir hedefi (TP1/TP2/TP3) borsadan kaldırır. Stop'a ve pozisyona dokunmaz.

    Hedef emri yalnız borsada hâlâ açıksa iptal edilir ve iptal borsadan DOĞRULANIR; doğrulanamazsa plan değişmez.
    Kaldırılan hedefin payı Stop ya da kalan hedeflerle kapanır. Plan "removed_targets" listesine işlenir:
    koruma döngüsü bu hedefi geri koymaz ve TP1 kaldırıldığında sahte "TP1 doldu, stopu girişe çek" tetiklenmez."""
    if index not in (1, 2, 3):
        raise ManualPlanActionError("Geçersiz hedef.", http_status=422)
    _manual_plan_guard(state, plan)
    symbol, direction = plan["symbol"], plan["direction"]
    position = await live_plan_position(client, symbol)
    if position is None or position["direction"] != direction:
        raise ManualPlanActionError("Borsada bu plana ait açık pozisyon doğrulanamadı.", http_status=409)
    rows = await _open_algo_rows(client, symbol)
    row = _row_for_client(rows, client_id_for(MANUAL_TARGET_KEYS[index - 1], plan["intent_id"]))
    if row is None:
        raise ManualPlanActionError(f"TP{index} borsada açık değil (gerçekleşmiş, kaldırılmış ya da hiç konmamış).", http_status=409)
    if not await _delete_algo_verified(client, symbol, row["algo_id"]):
        raise ManualPlanActionError(f"TP{index} iptali borsadan doğrulanamadı; hedef yerinde duruyor olabilir. Birkaç saniye sonra tekrar bak.", http_status=502)
    removed = sorted({*(int(item) for item in plan.get("removed_targets") or []), index})
    plan["removed_targets"] = removed
    if index == 1:
        plan.pop("tp12_algo_id", None)
    elif index == 2:
        plan.pop("tp2_algo_id", None)
    ids = plan.get("protection_ids")
    if isinstance(ids, list):
        plan["protection_ids"] = [item for item in ids if str(item) != str(row["algo_id"])]
    add_event(state, "MANUAL_TARGET_REMOVED", f"{symbol} TP{index} kullanıcı isteğiyle kaldırıldı; Stop yerinde.", symbol=symbol, plan_id=plan.get("id"))
    persist_state(state)
    return {"removed": f"TP{index}", "removed_targets": removed}


async def manual_trailing_step(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any], position: dict[str, Any]) -> bool:
    """Manuel plan için sunucu tarafı iz süren stop. Yalnız sıkılaştırır; aynı doğrulamalı stop değiştirme akışını kullanır.

    Aralıklıdır, küçük kıpırdamalarda taşımaz ve üst üste başarısız olursa kendini kapatır (mevcut stop yerinde kalır)."""
    from . import manual_trail

    trail = plan.get("trail")
    if not isinstance(trail, dict) or plan.get("source") != "MANUAL" or not live_plan_can_mutate(plan):
        return False
    if plan.get("protection_state") != "MATCHED" or not plan.get("stop_algo_id") or live_execution_blocked(state):
        return False
    pct = manual_trail.valid_trail_pct(trail.get("pct"))
    if pct is None or not manual_trail.trail_due(trail):
        return False
    try:
        mark = Decimal(str(position["mark_price"]))
        current_stop = Decimal(str(plan["stop_loss"]))
    except (KeyError, TypeError, ValueError, ArithmeticError):
        return False
    direction = str(plan.get("direction") or "").upper()
    if manual_trail.trail_target(direction, mark, current_stop, pct) is None:
        return False  # kaba hesap: taşımaya değmiyor; borsa kuralları okunmaz
    symbol = plan["symbol"]
    try:
        rules = await live_symbol_rules(client, symbol, "MARKET")
        target = manual_trail.trail_target(direction, mark, current_stop, pct, rules["tick"])
        if target is None:
            return False
        await manual_update_protection(client, state, plan, stop_loss=float(target), targets={}, tighten_only=True)
    except (ManualPlanActionError, LiveExchangeError) as exc:
        disabled = manual_trail.record_trail_failure(trail, sanitized_exception_message(exc) if isinstance(exc, LiveExchangeError) else str(exc))
        if disabled:
            plan.pop("trail", None)
            add_event(state, "MANUAL_TRAIL_DISABLED", f"{symbol} iz süren stop üst üste başarısız oldu; kapatıldı. Mevcut stop yerinde duruyor.", symbol=symbol, plan_id=plan.get("id"))
        persist_state(state)
        return False
    manual_trail.record_trail_move(trail)
    add_event(state, "MANUAL_TRAIL_MOVED", f"{symbol} iz süren stop {decimal_text(target)} seviyesine taşındı.", symbol=symbol, plan_id=plan.get("id"))
    persist_state(state)
    return True


MANUAL_TARGET_MAX_FAILURES = 10  # geçici borsa/ağ hataları hedefi kolayca silmesin


async def manual_close_target_step(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any], position: dict[str, Any], book: dict[str, Any] | None = None) -> bool:
    """Manuel plan için kapanış hedefi ("fiyat X olunca" ya da "net Y USDT kârda"): ulaşıldıysa reduce-only piyasa emriyle kapatır.

    Koruma döngüsüyle aynı kilit altında ~10 sn'de bir, hızlı bakış döngüsüyle (book verilir) yarım saniyede bir çalışır. Veri eksikse hiçbir şey yapmaz; stop ve hedefler yerinde kalır."""
    from . import manual_close_target

    target = plan.get("close_target")
    if not isinstance(target, dict) or plan.get("source") != "MANUAL" or not live_plan_can_mutate(plan):
        return False
    # Kapatma yeni risk açmaz (reduce-only); geçici "uzlaştırma gerekli", belirsiz durum ya da acil durdurma hedefi sessizce
    # engellememeli. Yalnız borsa hız sınırı beklenirken denenmez (emir zaten reddedilirdi, hata sayılmaz).
    if plan.get("status") in {"KAPANDI", "KAPATMA EMRİ GÖNDERİLDİ"} or account_rate_limit_active(state):
        return False
    direction = str(plan.get("direction") or "").upper()
    fee_rate = Decimal(str(sanitize_execution_policy(state.get("policy") or {})["fee_bps_per_side"])) / Decimal(10_000)
    entry = position.get("entry_price") or plan.get("entry_price")
    symbol = plan["symbol"]

    async def exit_price_now() -> Decimal | None:
        # Piyasa emriyle kapatınca gerçekte dolacak taraf: LONG satar (bid), SHORT geri alır (ask). Fiyat kısa süre
        # hedefe değip dönebildiği için işaret fiyatı (mark) yerine bu fiyata bakılır; mark geriden gelir.
        nonlocal book
        try:
            if book is None:
                book = await client.public_get("/fapi/v1/ticker/bookTicker", {"symbol": symbol})
            return manual_close_target.exit_side_price(direction, book.get("bidPrice"), book.get("askPrice"))
        except Exception:  # noqa: BLE001 - veri yoksa kapatma yapılmaz
            return None

    if target.get("mode") == "profit":
        # Net kâr hedefi gerçek çıkış fiyatıyla hesaplanır. Okunamazsa bu turda kapatılmaz, kısa süre sonra yeniden denenir.
        exit_price = await exit_price_now()
        if exit_price is None or not manual_close_target.reached(target, direction, exit_price, entry, position.get("quantity"), fee_rate):
            return False
    elif not manual_close_target.reached(target, direction, position.get("mark_price"), entry, position.get("quantity"), fee_rate):
        # Fiyat hedefi: işaret fiyatı geride kalsa bile borsada o fiyata dokunulduysa (çıkış tarafı) hedef sayılır.
        exit_price = await exit_price_now()
        if exit_price is None or not manual_close_target.reached(target, direction, exit_price, entry, position.get("quantity"), fee_rate):
            return False
    intent = f"manual-target-{plan['id']}-{target.get('set_at') or ''}"
    close_client_id = client_id_for("CLOSE", intent)
    close_ids = plan.setdefault("close_client_order_ids", [])
    if close_client_id not in close_ids:
        close_ids.append(close_client_id)
    persist_state(state)
    def register_failure(reason: str) -> bool:
        target["failures"] = int(target.get("failures") or 0) + 1
        target["last_error"] = reason[:200]
        if target["failures"] >= MANUAL_TARGET_MAX_FAILURES:
            plan.pop("close_target", None)
            add_event(state, "MANUAL_TARGET_DISABLED", f"{symbol} kapanış hedefi üst üste kapatılamadı; hedef kaldırıldı. Stop ve hedefler yerinde.", symbol=symbol, plan_id=plan.get("id"))
        persist_state(state)
        return False

    try:
        result = await close_tracked_symbol(client, symbol, intent)
    except LiveExchangeError as exc:
        return register_failure(sanitized_exception_message(exc))
    # Emir gönderildi diye kapandı sayılmaz: dolmadıysa ve borsada pozisyon hâlâ açıksa hedef yerinde kalır, bildirim gitmez.
    order_status = str((result or {}).get("status") or "").upper()
    if order_status != "FILLED":
        flat = await verify_symbol_flat(client, symbol)
        if flat is not True:
            return register_failure(f"Kapanış emri doğrulanamadı (emir durumu: {order_status or 'yok'}); pozisyon hâlâ açık.")
    plan["close_reason"] = "TARGET"
    plan["status"] = "KAPATMA EMRİ GÖNDERİLDİ" if result else "KAPANDI"
    plan["close_target_hit"] = {**target, "hit_mark": str(position.get("mark_price"))}
    plan.pop("close_target", None)
    add_event(state, "LIVE_CLOSE", f"{symbol} kapanış hedefine ulaştı ({manual_close_target.describe(target)}); pozisyon kapatıldı.",
              symbol=symbol, plan_id=plan.get("id"), fill_price=close_fill_price(result))
    persist_state(state)
    return True


def hedge_side(record: dict[str, Any] | None) -> str | None:
    """Kaydın Hedge tarafı (LONG/SHORT); tek yön kayıtlarında None."""
    side = str((record or {}).get("position_side") or "BOTH").upper()
    return side if side in {"LONG", "SHORT"} else None


def plan_client(client: "BinanceLiveClient", plan: dict[str, Any]) -> "BinanceLiveClient":
    """Hedge planı borsada yalnız kendi tarafını görür; tek yön planında istemci aynen döner."""
    side = hedge_side(plan)
    return client.side_view(side) if side else client


def algos_for_plan(rows: list[dict[str, Any]], plan: dict[str, Any]) -> list[dict[str, Any]]:
    side = hedge_side(plan)
    return [row for row in rows if str(row.get("position_side") or "BOTH").upper() == side] if side else rows


def hedge_entry_snapshot(snapshot: dict[str, Any], symbol: str, side: str) -> dict[str, Any]:
    """Hedge girişinde aynı coinin KARŞI tarafı engel sayılmaz; diğer her şey (limitler için) aynen sayılır."""
    target = normalize_symbol(symbol)

    def keep(row: Any) -> bool:
        return not isinstance(row, dict) or normalize_symbol(str(row.get("symbol") or "")) != target or hedge_side(row) in (None, side)

    return {**snapshot, "hedge_mode": False,
            **{key: [row for row in snapshot.get(key) or [] if keep(row)] for key in ("positions", "open_orders", "open_algo_orders")}}


def hedge_entry_plans(state: dict[str, Any], symbol: str, side: str | None) -> list[dict[str, Any]]:
    target = normalize_symbol(symbol)
    return [plan for plan in state.get("plans", {}).values()
            if not side or not isinstance(plan, dict) or normalize_symbol(str(plan.get("symbol") or "")) != target
            or hedge_side(plan) in (None, side)]


async def run_manual_close_targets(client: BinanceLiveClient, state: dict[str, Any], positions: dict[str, Any], books: dict[str, Any] | None = None) -> None:
    """Kapanış hedefi (fiyat / net kâr) koruma durumundan BAĞIMSIZ kontrol edilir.

    Eskiden yalnız koruma "eşleşti" turunda bakılıyordu; koruma onarılırken, TP1 sonrası emirler değişirken ya da
    eşleşme geçici belirsizken hedefe ulaşılsa bile pozisyon kapanmıyordu. Kapatma reduce-only piyasa emridir ve
    yalnız sahipliği doğrulanmış (live_plan_can_mutate) MANUAL planlar için çalışır."""
    for plan in list(state.get("plans", {}).values()):
        if not isinstance(plan.get("close_target"), dict) or plan.get("status") in {"KAPANDI", "İPTAL"}:
            continue
        try:
            own = plan_client(client, plan)
            # `positions` coin başına tek satırdır; Hedge planı kendi tarafını ayrıca okur.
            position = await live_plan_position(own, plan.get("symbol")) if hedge_side(plan) else positions.get(plan.get("symbol"))
            if position is None:
                continue
            await manual_close_target_step(own, state, plan, position, (books or {}).get(plan.get("symbol")))
        except Exception as exc:  # noqa: BLE001 - kapanış hedefi hatası ana koruma döngüsünü asla durdurmaz
            logger.warning("MANUAL_TARGET_DEFERRED symbol=%s error=%s", plan.get("symbol"), type(exc).__name__)


async def _install_stop_bridge(
    client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any], quantity: Decimal, price: str, sequence: int | str,
) -> int | None:
    """Stop değişiminin arasında pozisyonu örtmek için ESKİ stop fiyatında, miktarlı ve yalnız-azaltan geçici stop kurar.

    Kurulamazsa/doğrulanamazsa None döner ve çağıran eski akışla (sil -> kur) devam eder; yani bu adım özelliği
    kısıtlamaz, yalnız mümkün olduğunda korumasız anı kapatır."""
    symbol, direction = plan["symbol"], plan["direction"]
    client_id = client_id_for(f"SLBR{sequence}", plan["intent_id"])
    bridge_ids = plan.setdefault("stop_bridge_client_ids", [])
    if client_id not in bridge_ids:
        bridge_ids.append(client_id)
    persist_state(state)
    params = {"algoType": "CONDITIONAL", "symbol": symbol, "side": "SELL" if direction == "LONG" else "BUY",
              "workingType": "MARK_PRICE", "priceProtect": "TRUE", "type": "STOP_MARKET", "triggerPrice": price,
              "quantity": decimal_text(quantity), "reduceOnly": "true", "clientAlgoId": client_id}
    try:
        placed = await post_algo(client, params)
        algo_id = int((placed or {}).get("algoId") or 0)
        if algo_id <= 0:
            return None
        if _row_for_client(await _open_algo_rows(client, symbol), client_id) is None:
            await _delete_algo_verified(client, symbol, algo_id)
            return None
        return algo_id
    except (LiveExchangeError, ManualPlanActionError, TypeError, ValueError, ArithmeticError):
        return None


async def _drop_stop_bridge(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any], algo_id: int | None) -> None:
    if not algo_id:
        return
    try:
        removed = await _delete_algo_verified(client, plan["symbol"], algo_id)
    except (LiveExchangeError, ManualPlanActionError):
        removed = False
    if not removed:
        # Yalnız-azaltan olduğu için pozisyonu büyütemez; kimliği kayıtlı kaldığı için sonraki temizlikte silinir.
        add_event(state, "MANUAL_STOP_BRIDGE_LEFT", f"{plan['symbol']} geçici köprü stopu silinemedi; sonraki temizlikte kaldırılacak.", symbol=plan["symbol"], plan_id=plan.get("id"))


async def _add_manual_stop(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any], new_stop: Decimal) -> str:
    """Stopsuz açılmış manuel pozisyona ilk stopu ekler. Başarısız olursa pozisyona dokunulmaz (zaten stopsuz açılmıştı)."""
    symbol, direction = plan["symbol"], plan["direction"]
    params = {"algoType": "CONDITIONAL", "symbol": symbol, "side": "SELL" if direction == "LONG" else "BUY",
              "workingType": "MARK_PRICE", "priceProtect": "TRUE", "type": "STOP_MARKET", "closePosition": "true",
              "triggerPrice": decimal_text(new_stop), "clientAlgoId": client_id_for("SLADD", plan["intent_id"])}
    try:
        verified = await install_verified_stop(client, state, plan, params, None)
        algo_id = int(verified["algoId"])
    except (LiveExchangeError, KeyError, TypeError, ValueError) as exc:
        add_event(state, "MANUAL_STOP_ADD_FAILED", f"{symbol} stop eklenemedi; pozisyon stopsuz devam ediyor.", symbol=symbol, plan_id=plan.get("id"))
        persist_state(state)
        raise ManualPlanActionError("Stop kurulamadı; pozisyon stopsuz devam ediyor. Tekrar dene.", http_status=409) from exc
    plan.update(stop_loss=decimal_text(new_stop), stop_client_id=params["clientAlgoId"], stop_algo_id=algo_id,
                no_stop=False, stop_added_at=now_iso(), protection_state="MATCHED", protection_match_reason="EXACT_IDENTITY")
    ids = [item for item in (plan.get("protection_ids") or []) if item != algo_id]
    plan["protection_ids"] = [algo_id, *ids]
    if plan.get("no_targets"):
        plan["status"] = "KORUMA AKTİF"  # hedefsiz pozisyon: stop artık tek koruma
    add_event(state, "MANUAL_STOP_ADDED", f"{symbol} stopsuz pozisyona stop eklendi ({plan['stop_loss']}).", symbol=symbol, plan_id=plan.get("id"))
    persist_state(state)
    return "ADDED"


async def _replace_manual_stop(
    client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any], new_stop: Decimal, *, quantity: Decimal | None = None,
) -> str:
    symbol, direction = plan["symbol"], plan["direction"]
    old_stop, old_client, old_algo = plan["stop_loss"], plan.get("stop_client_id"), plan["stop_algo_id"]
    sequence = int(plan.get("stop_move_count") or 0) + 1
    bridge_id = await _install_stop_bridge(client, state, plan, quantity, old_stop, sequence) if quantity else None
    if not await _delete_algo_verified(client, symbol, old_algo):
        await _drop_stop_bridge(client, state, plan, bridge_id)
        raise ManualPlanActionError("Eski stop borsadan kaldırılamadı; hiçbir şey değişmedi.", http_status=409)
    plan["stop_move_count"] = sequence
    params = {"algoType": "CONDITIONAL", "symbol": symbol, "side": "SELL" if direction == "LONG" else "BUY",
              "workingType": "MARK_PRICE", "priceProtect": "TRUE", "type": "STOP_MARKET", "closePosition": "true"}
    plan.update(stop_loss=decimal_text(new_stop), stop_client_id=client_id_for(f"SLMV{sequence}", plan["intent_id"]),
                stop_algo_id=None, previous_stop_loss=old_stop, protection_state="MISSING")
    persist_state(state)
    try:
        verified = await install_verified_stop(client, state, plan, {**params, "triggerPrice": plan["stop_loss"], "clientAlgoId": plan["stop_client_id"]}, None)
        plan["stop_algo_id"] = int(verified["algoId"])
        plan["protection_state"] = "MATCHED"
        add_event(state, "MANUAL_STOP_MOVED", f"{symbol} stop {old_stop} → {plan['stop_loss']} taşındı.", symbol=symbol, plan_id=plan.get("id"))
        persist_state(state)
        await _drop_stop_bridge(client, state, plan, bridge_id)
        return "MOVED"
    except LiveExchangeError:
        pass
    plan.update(stop_loss=old_stop, stop_client_id=client_id_for(f"SLRB{sequence}", plan["intent_id"]), stop_algo_id=None)
    persist_state(state)
    try:
        verified = await install_verified_stop(client, state, plan, {**params, "triggerPrice": old_stop, "clientAlgoId": plan["stop_client_id"]}, None)
        plan["stop_algo_id"] = int(verified["algoId"])
        plan["protection_state"] = "MATCHED"
        add_event(state, "MANUAL_STOP_RESTORED", f"{symbol} yeni stop kurulamadı; eski stop ({old_stop}) geri kuruldu.", symbol=symbol, plan_id=plan.get("id"))
        persist_state(state)
        await _drop_stop_bridge(client, state, plan, bridge_id)
        raise ManualPlanActionError("Yeni stop kurulamadı; eski stop geri kuruldu, pozisyon korumalı.", http_status=409)
    except LiveExchangeError as exc:
        add_event(state, "MANUAL_STOP_FAILED", f"{symbol} stop taşınamadı ve eskisi geri kurulamadı; pozisyon reduce-only kapatılıyor.", symbol=symbol, plan_id=plan.get("id"))
        close_intent = f"stopmove-{plan['id']}-{sequence}"
        close_ids = plan.setdefault("close_client_order_ids", [])
        close_id = client_id_for("CLOSE", close_intent)
        if close_id not in close_ids:
            close_ids.append(close_id)
        plan["status"] = "GÜVENLİK KAPATMASI · DOĞRULAMA BEKLİYOR"
        plan["last_error"] = sanitized_exception_message(exc)
        persist_state(state)
        await close_tracked_symbol(client, symbol, close_intent)
        raise ManualPlanActionError("Stop kurulamadı; pozisyon güvenlik için kapatıldı.", http_status=502) from exc


async def manual_reduce_position(
    client: BinanceLiveClient,
    state: dict[str, Any],
    plan: dict[str, Any],
    *,
    percent: int | None = None,
    quantity_to_close: Decimal | None = None,
) -> dict[str, Any]:
    """Manuel pozisyonun %25/%50/%75'ini (ya da tek bir işlemin miktarını) reduce-only MARKET ile kapatır; açık TP1/TP2 miktarlarını kalana göre küçültür.

    reduce-only olduğu için pozisyon büyüyemez veya yön değiştiremez. Stop tam-kapatma emri olduğu için kalan
    pozisyonu korumaya devam eder. Hedef küçültme başarısız olursa pozisyon güvende kalır; olay kaydedilir.
    """
    _manual_plan_guard(state, plan)
    if quantity_to_close is None and percent not in (25, 50, 75):
        raise ManualPlanActionError("Kısmi kapatma oranı %25, %50 veya %75 olmalı.", http_status=422)
    if quantity_to_close is not None and (not quantity_to_close.is_finite() or quantity_to_close <= 0):
        raise ManualPlanActionError("Kapatılacak miktar geçersiz.", http_status=422)
    symbol, direction = plan["symbol"], plan["direction"]
    position = await live_plan_position(client, symbol)
    if position is None or position["direction"] != direction:
        raise ManualPlanActionError("Borsada bu plana ait açık pozisyon doğrulanamadı.", http_status=409)
    rules = await live_symbol_rules(client, symbol, "MARKET")
    quantity = Decimal(str(position["quantity"]))
    mark = Decimal(str(position["mark_price"]))
    reduce_quantity = floor_step(quantity_to_close if quantity_to_close is not None else quantity * Decimal(percent or 0) / Decimal(100), rules["step"])
    remaining = quantity - reduce_quantity
    if reduce_quantity < rules["min_qty"] or reduce_quantity <= 0 or remaining < rules["min_qty"] or remaining * mark < rules["min_notional"]:
        raise ManualPlanActionError("Pozisyon kısmi kapatma için çok küçük (kalan kısım Binance alt sınırının altında kalır); tamamını kapat.", http_status=422)
    sequence = int(plan.get("reduce_count") or 0) + 1
    client_id = client_id_for("REDUC", f"reduce-{plan['id']}-{sequence}")
    close_ids = plan.setdefault("close_client_order_ids", [])
    if client_id not in close_ids:
        close_ids.append(client_id)
    plan["reduce_count"] = sequence
    persist_state(state)
    params = {"symbol": symbol, "side": "SELL" if direction == "LONG" else "BUY", "type": "MARKET",
              "quantity": decimal_text(reduce_quantity), "reduceOnly": "true",
              "newClientOrderId": client_id, "newOrderRespType": "RESULT"}
    try:
        order = await client.signed("POST", "/fapi/v1/order", params)
    except LiveExchangeError as exc:
        if not exc.unknown_execution:
            raise ManualPlanActionError(f"Kısmi kapatma emri reddedildi: {sanitized_exception_message(exc)}", http_status=409) from exc
        order = await find_order(client, symbol, client_id)
        if order is None:
            raise ManualPlanActionError("Kısmi kapatma sonucu doğrulanamadı; birkaç saniye sonra pozisyonu kontrol et.", http_status=502) from exc
    if isinstance(order, dict) and order.get("orderId"):
        known = plan.setdefault("exchange_order_ids", [])
        if int(order["orderId"]) not in known:
            known.append(int(order["orderId"]))
    after = await live_plan_position(client, symbol)
    remaining_now = Decimal(str(after["quantity"])) if after is not None else Decimal("0")
    resized: dict[str, str] = {}
    if after is not None and remaining_now > 0:
        rows = await _open_algo_rows(client, symbol)
        for key, fraction in (("TP12", plan_tp1_fraction(plan)), ("TP2", plan_tp2_fraction(plan))):
            row = _row_for_client(rows, client_id_for(key, plan["intent_id"]))
            if row is None:
                continue
            try:
                old_quantity = Decimal(str(row.get("quantity")))
            except (TypeError, ValueError, ArithmeticError):
                continue
            new_quantity = floor_step(remaining_now * fraction, rules["step"])
            if new_quantity >= old_quantity:
                continue
            if not await _delete_algo_verified(client, symbol, row["algo_id"]):
                resized[key] = "UNCHANGED"
                continue
            if not manual_target_quantity_ok(new_quantity, mark, rules):
                resized[key] = "MERGED_INTO_TP3"  # pay küçüldü; kalanın tamamını TP3/Stop kapatır
                continue
            try:
                placed = await post_algo(client, {
                    "algoType": "CONDITIONAL", "symbol": symbol, "side": "SELL" if direction == "LONG" else "BUY",
                    "workingType": TARGET_WORKING_TYPE, "priceProtect": "TRUE", "type": "TAKE_PROFIT_MARKET",
                    "triggerPrice": str(row.get("trigger_price")), "quantity": decimal_text(new_quantity),
                    "reduceOnly": "true", "clientAlgoId": client_id_for(key, plan["intent_id"]),
                })
                algo_id = int((placed or {}).get("algoId") or 0)
                if algo_id:
                    plan["tp12_algo_id" if key == "TP12" else "tp2_algo_id"] = algo_id
                    plan["tp12_quantity" if key == "TP12" else "tp2_quantity"] = decimal_text(new_quantity)
                resized[key] = "RESIZED" if algo_id else "MISSING"
            except LiveExchangeError:
                resized[key] = "MISSING"
            if resized[key] == "MISSING":
                add_event(state, "MANUAL_TARGET_MISSING", f"{symbol} {key} kısmi kapatma sonrası yeniden konamadı; bu pay Stop veya TP3 ile kapanır.", symbol=symbol, plan_id=plan.get("id"))
    add_event(state, "MANUAL_REDUCE", f"{symbol} pozisyonun %{percent}'i reduce-only kapatıldı." if quantity_to_close is None else f"{symbol} tek işlem ({decimal_text(reduce_quantity)}) reduce-only kapatıldı.", symbol=symbol, plan_id=plan.get("id"),
              reduced_quantity=decimal_text(reduce_quantity), remaining_quantity=decimal_text(remaining_now), targets=resized)
    persist_state(state)
    return {"reduced_quantity": decimal_text(reduce_quantity), "remaining_quantity": decimal_text(remaining_now), "targets": resized}


async def manual_add_to_position(
    client: BinanceLiveClient,
    state: dict[str, Any],
    plan: dict[str, Any],
    *,
    margin_usdt: float,
) -> dict[str, Any]:
    """Manuel pozisyona AYNI yönde ek alım (market). Yalnız doğrulanmış MANUEL planlar.

    Sıra (hepsi position_guard altında): 1) plan/pozisyon/kural doğrulaması, 2) risk sınırları (toplam teminat, toplam
    stop zararı), 3) plan beklenen miktarı ARTIRILIR (aksi halde sahiplik kontrolü 'pozisyon > beklenen' görüp planı
    bozar), 4) market emri, 5) kesin red ise miktar geri alınır, 6) dolum sonrası plan miktarı/giriş ortalaması
    borsadan okunur, 7) TP1/TP2 miktarları yeni toplama göre büyütülür, 8) stop (tam-kapatma) hâlâ borsada mı doğrulanır;
    yoksa pozisyon güvenlik için kapatılır. Stop ve TP3 tam-kapatma emri olduğu için yeni miktarı otomatik kapsar."""
    _manual_plan_guard(state, plan)
    no_stop = plan_is_user_no_stop(plan)  # kullanıcı bilerek stopsuz açtı: ek alımda da stop sınırı uygulanmaz
    margin = Decimal(str(margin_usdt))
    if not margin.is_finite() or margin < Decimal("5"):
        raise ManualPlanActionError("Ek alım teminatı en az 5 USDT olmalı.", http_status=422)
    symbol, direction = plan["symbol"], plan["direction"]
    position = await live_plan_position(client, symbol)
    if position is None or position["direction"] != direction:
        raise ManualPlanActionError("Borsada bu plana ait açık pozisyon doğrulanamadı.", http_status=409)
    try:
        leverage = Decimal(str(position.get("leverage") or plan.get("leverage")))
        mark = Decimal(str(position["mark_price"]))
        quantity = Decimal(str(position["quantity"]))
        entry = Decimal(str(position["entry_price"]))
        stop = Decimal(1) if no_stop else Decimal(str(plan["stop_loss"]))
    except (TypeError, ValueError, ArithmeticError) as exc:
        raise ManualPlanActionError("Pozisyon bilgisi (kaldıraç/fiyat/stop) okunamadı; ek alım yapılmadı.", http_status=503) from exc
    if not all(value.is_finite() and value > 0 for value in (leverage, mark, quantity, entry, stop)):
        raise ManualPlanActionError("Pozisyon bilgisi geçersiz; ek alım yapılmadı.", http_status=503)
    rules = await live_symbol_rules(client, symbol, "MARKET")
    add_quantity = floor_step(margin * leverage / mark, rules["step"])
    if add_quantity < rules["min_qty"] or add_quantity <= 0 or add_quantity * mark < rules["min_notional"]:
        raise ManualPlanActionError("Ek alım miktarı Binance alt sınırının altında; teminatı artır.", http_status=422)
    if quantity + add_quantity > rules.get("max_qty", Decimal("Infinity")):
        raise ManualPlanActionError("Toplam miktar Binance üst sınırını aşar; teminatı azalt.", http_status=422)
    new_total = quantity + add_quantity
    new_entry = (entry * quantity + mark * add_quantity) / new_total  # tahmin; dolumdan sonra borsa değeri okunur
    policy = state.get("policy") or {}
    # Sınır 1: bu pozisyonun toplam teminatı sistem tavanını aşamaz.
    total_margin = new_total * mark / leverage
    if total_margin > Decimal(str(HARD_MAX_MARGIN_USDT)) + Decimal("0.01"):
        room = max(Decimal(0), Decimal(str(HARD_MAX_MARGIN_USDT)) - quantity * mark / leverage)
        raise ManualPlanActionError(f"Toplam teminat {HARD_MAX_MARGIN_USDT:g} USDT sistem tavanını aşar; en fazla yaklaşık {room:.1f} USDT ekleyebilirsin.", http_status=422)
    # Sınır 2: toplam pozisyonun stopta vereceği zarar, kullanıcının işlem başı zarar limitini aşamaz (stop girişin lehine ise sorun yok).
    loss_limit = Decimal(str(policy.get("max_loss_per_trade", HARD_MAX_LOSS_PER_TRADE_USDT)))
    gap = (new_entry - stop) if direction == "LONG" else (stop - new_entry)
    worst_loss = Decimal(0) if no_stop else new_total * gap if gap > 0 else Decimal(0)
    if worst_loss > loss_limit + Decimal("0.01"):
        raise ManualPlanActionError(f"Ek alımla stopta olası zarar {worst_loss:.2f} USDT olur; işlem başı zarar limitin {loss_limit:.2f} USDT. Stopu girişe yaklaştır ya da daha küçük ekle.", http_status=422)
    if live_execution_blocked(state):
        raise ManualPlanActionError("Canlı yürütme kilitli; ek alım yapılmadı.", http_status=423)
    if len(manual_tickets.reconcile(plan, quantity, entry, now=now_iso(), step=rules["step"])) >= manual_tickets.MAX_TICKETS:
        raise ManualPlanActionError(f"Bu coinde en fazla {manual_tickets.MAX_TICKETS} işlem açılabilir.", http_status=422)
    sequence = int(plan.get("add_count") or 0) + 1
    client_id = client_id_for("ADDON", f"add-{plan['id']}-{sequence}")
    had_requested = "requested_quantity" in plan
    expected_before = Decimal(str(plan.get("requested_quantity", plan.get("quantity"))))
    plan["requested_quantity"] = decimal_text(expected_before + add_quantity)
    plan["add_count"] = sequence
    plan.setdefault("add_client_order_ids", []).append(client_id)
    persist_state(state)
    params = {"symbol": symbol, "side": "BUY" if direction == "LONG" else "SELL", "type": "MARKET",
              "quantity": decimal_text(add_quantity), "newClientOrderId": client_id, "newOrderRespType": "RESULT"}
    order: dict[str, Any] | None
    try:
        order = await client.signed("POST", "/fapi/v1/order", params)
    except LiveExchangeError as exc:
        if not exc.unknown_execution:
            # Kesin red: emir borsaya girmedi; beklenen miktar geri alınır.
            if had_requested:
                plan["requested_quantity"] = decimal_text(expected_before)
            else:
                plan.pop("requested_quantity", None)
            plan["add_count"] = sequence - 1
            plan["add_client_order_ids"].remove(client_id)
            persist_state(state)
            raise ManualPlanActionError(f"Ek alım emri reddedildi: {sanitized_exception_message(exc)}", http_status=409) from exc
        order = await find_order(client, symbol, client_id)
        if order is None:
            # Emrin dolup dolmadığı bilinmiyor: beklenen miktar artırılmış KALIR (pozisyon beklenenden büyük görünüp plan bozulmasın).
            add_event(state, "MANUAL_ADD_UNKNOWN", f"{symbol} ek alım sonucu doğrulanamadı; pozisyonu kontrol et.", symbol=symbol, plan_id=plan.get("id"))
            persist_state(state)
            raise ManualPlanActionError("Ek alım sonucu doğrulanamadı; birkaç saniye sonra pozisyonu kontrol et.", http_status=502) from exc
    if isinstance(order, dict) and order.get("orderId"):
        known = plan.setdefault("exchange_order_ids", [])
        if int(order["orderId"]) not in known:
            known.append(int(order["orderId"]))
    after = await live_plan_position(client, symbol)
    if after is None or after["direction"] != direction:
        add_event(state, "MANUAL_ADD_UNVERIFIED", f"{symbol} ek alım sonrası pozisyon doğrulanamadı.", symbol=symbol, plan_id=plan.get("id"))
        persist_state(state)
        raise ManualPlanActionError("Ek alım sonrası pozisyon doğrulanamadı; pozisyonu kontrol et.", http_status=502)
    new_quantity_total = Decimal(str(after["quantity"]))
    filled = new_quantity_total - quantity
    if filled < 0:
        filled = Decimal(0)
    # Gerçek dolum miktarına göre beklenen miktarı düzelt (kısmi dolum olabilir) ve planı borsa değerlerine eşitle.
    plan["requested_quantity"] = decimal_text(expected_before + filled)
    plan["quantity"] = decimal_text(new_quantity_total)
    try:
        plan["entry_price"] = decimal_text(Decimal(str(after["entry_price"])))
    except (TypeError, ValueError, ArithmeticError):
        pass
    if plan.get("initial_quantity"):
        plan["initial_quantity"] = decimal_text(Decimal(str(plan["initial_quantity"])) + filled)
    ticket: dict[str, Any] | None = None
    if filled > 0:
        try:
            price = manual_tickets.fill_price(order, quantity, entry, new_quantity_total, Decimal(str(after["entry_price"])))
        except (TypeError, ValueError, ArithmeticError):
            price = None
        ticket = manual_tickets.add_ticket(plan, filled, price or mark, now=now_iso())
    persist_state(state)
    resized: dict[str, str] = {}
    rows = await _open_algo_rows(client, symbol)
    if no_stop:
        stop_row: dict[str, Any] | None = {"stopless": True}
    else:
        stop_row = _row_for_client(rows, str(plan.get("stop_client_id") or ""))
    if stop_row is None and plan.get("stop_algo_id"):
        stop_row = next((row for row in rows if str(row.get("algo_id")) == str(plan.get("stop_algo_id"))
                         and str(row.get("status") or "").upper() in {"NEW", "WORKING", "PENDING_NEW"}), None)
    if stop_row is None:
        add_event(state, "MANUAL_ADD_STOP_MISSING", f"{symbol} ek alım sonrası stop doğrulanamadı; pozisyon güvenlik için kapatılıyor.", symbol=symbol, plan_id=plan.get("id"))
        plan["status"] = "GÜVENLİK KAPATMASI · DOĞRULAMA BEKLİYOR"
        persist_state(state)
        await close_tracked_symbol(client, symbol, f"add-safety-{plan['id']}-{sequence}")
        raise ManualPlanActionError("Ek alım sonrası stop doğrulanamadı; pozisyon güvenlik için kapatıldı.", http_status=502)
    for key, fraction in (("TP12", plan_tp1_fraction(plan)), ("TP2", plan_tp2_fraction(plan))):
        row = _row_for_client(rows, client_id_for(key, plan["intent_id"]))
        if row is None:
            continue
        try:
            old_quantity = Decimal(str(row.get("quantity")))
        except (TypeError, ValueError, ArithmeticError):
            continue
        new_target = floor_step(new_quantity_total * fraction, rules["step"])
        if new_target <= old_quantity:
            continue
        if not await _delete_algo_verified(client, symbol, row["algo_id"]):
            resized[key] = "UNCHANGED"
            continue
        if not manual_target_quantity_ok(new_target, mark, rules):
            resized[key] = "MERGED_INTO_TP3"
            continue
        try:
            placed = await post_algo(client, {
                "algoType": "CONDITIONAL", "symbol": symbol, "side": "SELL" if direction == "LONG" else "BUY",
                "workingType": TARGET_WORKING_TYPE, "priceProtect": "TRUE", "type": "TAKE_PROFIT_MARKET",
                "triggerPrice": str(row.get("trigger_price")), "quantity": decimal_text(new_target),
                "reduceOnly": "true", "clientAlgoId": client_id_for(key, plan["intent_id"]),
            })
            algo_id = int((placed or {}).get("algoId") or 0)
            if algo_id:
                plan["tp12_algo_id" if key == "TP12" else "tp2_algo_id"] = algo_id
                plan["tp12_quantity" if key == "TP12" else "tp2_quantity"] = decimal_text(new_target)
            resized[key] = "RESIZED" if algo_id else "MISSING"
        except LiveExchangeError:
            resized[key] = "MISSING"
        if resized[key] == "MISSING":
            add_event(state, "MANUAL_TARGET_MISSING", f"{symbol} {key} ek alım sonrası yeniden konamadı; bu pay Stop veya TP3 ile kapanır.", symbol=symbol, plan_id=plan.get("id"))
    add_event(state, "MANUAL_ADD", f"{symbol} pozisyona ek alım yapıldı.", symbol=symbol, plan_id=plan.get("id"),
              added_quantity=decimal_text(filled), total_quantity=decimal_text(new_quantity_total), targets=resized)
    persist_state(state)
    return {"added_quantity": decimal_text(filled), "total_quantity": decimal_text(new_quantity_total),
            "entry_price": plan.get("entry_price"), "targets": resized, "ticket": ticket}


async def manual_fill_risk_audit(
    client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any], position: dict[str, Any],
) -> bool:
    """Manual plans only: re-check risk from the real fill. Returns True when the position was closed.

    Slippage or a partial fill that pushes the real stop risk beyond 150% of the planned
    risk is treated as a breach: the position is closed reduce-only. Other plans are never touched.
    """
    if plan.get("source") != "MANUAL" or plan.get("manual_fill_audit"):
        return False
    try:
        entry = Decimal(str(position["entry_price"]))
        quantity = Decimal(str(position["quantity"]))
        stop = Decimal(str(plan["stop_loss"]))
        planned = Decimal(str(plan["initial_risk_usdt"]))
        if not all(v.is_finite() and v > 0 for v in (entry, quantity, stop, planned)):
            raise ValueError("invalid")
        actual = quantity * abs(entry - stop)
        wrong_side = (plan["direction"] == "LONG" and stop >= entry) or (plan["direction"] == "SHORT" and stop <= entry)
    except (KeyError, TypeError, ValueError, ArithmeticError):
        plan["manual_fill_audit"] = {"checked_at": now_iso(), "result": "UNVERIFIED"}
        add_event(state, "MANUAL_FILL_AUDIT_UNVERIFIED", f"{plan.get('symbol')} dolum riski doğrulanamadı; Stop korunuyor.", symbol=plan.get("symbol"))
        persist_state(state)
        return False
    breach = wrong_side or actual > planned * MANUAL_FILL_RISK_TOLERANCE
    plan["manual_fill_audit"] = {
        "checked_at": now_iso(), "result": "BREACH" if breach else "OK",
        "actual_risk_usdt": decimal_text(actual), "planned_risk_usdt": decimal_text(planned),
        "fill_price": decimal_text(entry), "filled_quantity": decimal_text(quantity),
    }
    if not breach:
        persist_state(state)
        return False
    symbol = plan["symbol"]
    add_event(state, "MANUAL_FILL_RISK_BREACH", f"{symbol} gerçek dolum riski {decimal_text(actual)} USDT, plan {decimal_text(planned)} USDT; pozisyon reduce-only kapatılıyor.", symbol=symbol, plan_id=plan.get("id"))
    close_intent = f"fillrisk-{plan['id']}"
    plan["close_reason"] = close_reason_for_intent(close_intent)
    close_ids = plan.setdefault("close_client_order_ids", [])
    close_id = client_id_for("CLOSE", close_intent)
    if close_id not in close_ids:
        close_ids.append(close_id)
    plan["status"] = "GÜVENLİK KAPATMASI · DOĞRULAMA BEKLİYOR"
    persist_state(state)
    await close_tracked_symbol(client, symbol, close_intent)
    return True


async def safety_close_after_stop_failure(
    client: BinanceLiveClient,
    state: dict[str, Any],
    plan: dict[str, Any],
    symbol: str,
    exc: Exception,
) -> None:
    """Stop kurulamadığında izlenen pozisyonu reduce-only kapatır (V25 ve Original V2 ortak)."""
    plan["status"] = "STOP BAŞARISIZ · KAPATILIYOR"
    plan["stop_install_failed"] = True
    add_event(state, "PROTECTION_FAIL", f"{symbol} Stop kurulamadı; tracked pozisyon reduce-only kapatılıyor.", symbol=symbol)
    close_intent = f"protection-{plan['id']}"
    close_client_id = client_id_for("CLOSE", close_intent)
    close_ids = plan.setdefault("close_client_order_ids", [])
    if close_client_id not in close_ids:
        close_ids.append(close_client_id)
    persist_state(state)
    cancellation_error = None
    if entry_remainder_needs_settlement(plan):
        plan["entry_remainder_pending"] = True
        persist_state(state)
        try:
            await settle_live_entry_remainder(client, state, plan)
        except LiveExchangeError as entry_exc:
            cancellation_error = entry_exc
            record_entry_remainder_uncertain(state, plan, entry_exc)
        latest_position = await live_plan_position(client, symbol)
        if latest_position is not None and not confirm_live_plan_provenance(plan, latest_position):
            plan["provenance_state"] = "BROKEN"
            plan["protection_state"] = "UNKNOWN"
            ownership_error = LiveExchangeError("Stop hatası sonrası pozisyon sahipliği doğrulanamadı; belirsiz pozisyon kapatılmadı.", unknown_execution=True)
            record_entry_remainder_uncertain(state, plan, ownership_error)
            raise ownership_error
    close_result = await close_tracked_symbol(client, symbol, close_intent)
    if close_result and close_result.get("orderId"):
        order_id = int(close_result["orderId"])
        known = plan.setdefault("exchange_order_ids", [])
        if order_id not in known:
            known.append(order_id)
    plan["close_reason"] = close_reason_for_intent(close_intent)
    plan["safety_close_status"] = "SUBMITTED" if close_result is not None else "NO_POSITION"
    plan["status"] = "GÜVENLİK KAPATMASI · DOĞRULAMA BEKLİYOR" if close_result is not None else "GÜVENLİK KONTROLÜ · POZİSYON YOK"
    plan["last_error"] = str(exc)[:240]
    if cancellation_error is not None:
        persist_state(state)
        raise LiveExchangeError("Stop kurulamadı; reduce-only kapatma denendi ancak giriş kalanının iptali belirsiz.", unknown_execution=True) from cancellation_error
    plan["entry_remainder_pending"] = False
    persist_state(state)


async def install_manual_tp2(
    client: BinanceLiveClient,
    state: dict[str, Any],
    plan: dict[str, Any],
    common: dict[str, Any],
    position_quantity: Decimal,
    step: Decimal,
    min_qty: Decimal,
    min_notional: Decimal,
    mark_price: Decimal,
    existing_algos: list[dict[str, Any]] | None,
) -> int | None:
    """Yalnız MANUAL planlar: TP2 fiyatında pozisyonun seçilen payını (varsayılan %20) kapatan reduce-only hedef.

    Stop ve TP1 kurulduktan sonra çağrılır. Konamazsa hiçbir şey kilitlenmez: o pay TP3 (kalanın
    tamamını kapatan emir) veya Stop ile kapanır. reduce-only olduğu için pozisyonu asla büyütemez.
    """
    if plan.get("tp2_algo_id"):
        return int(plan["tp2_algo_id"])
    targets = plan.get("targets")
    if not isinstance(targets, list) or len(targets) < 3:
        return None
    fraction = plan_tp2_fraction(plan)
    if fraction <= 0:
        return None
    quantity = floor_step(position_quantity * fraction, step)
    if not manual_target_quantity_ok(quantity, mark_price, {"min_qty": min_qty, "min_notional": min_notional}):
        plan["tp2_status"] = "MERGED_INTO_TP3"
        add_event(state, "MANUAL_TP2_MERGED", f"{plan['symbol']} TP2 payı Binance alt sınırının altında; bu pay TP3 ile kapanacak.",
                  symbol=plan["symbol"], plan_id=plan.get("id"))
        return None
    key = client_id_for("TP2", plan["intent_id"])
    try:
        result = await post_entry_protection_algo(client, {
            **common, "type": "TAKE_PROFIT_MARKET", "workingType": TARGET_WORKING_TYPE, "triggerPrice": targets[1],
            "quantity": decimal_text(quantity), "reduceOnly": "true", "clientAlgoId": key,
        }, existing_algos)
    except LiveExchangeError as exc:
        plan["tp2_status"] = "NOT_PLACED"
        add_event(state, "MANUAL_TP2_NOT_PLACED", f"{plan['symbol']} TP2 emri konamadı; bu pay TP3 veya Stop ile kapanacak.",
                  symbol=plan["symbol"], plan_id=plan.get("id"), reason=sanitized_exception_message(exc))
        return None
    algo_id = int(result.get("algoId") or 0) if isinstance(result, dict) else 0
    if algo_id <= 0:
        plan["tp2_status"] = "NOT_PLACED"
        return None
    plan.update({"tp2_algo_id": algo_id, "tp2_client_id": key, "tp2_status": "PLACED"})
    return algo_id


class _SkipStop(Exception):
    """Kullanıcı bilerek stopsuz açtı: install_protection stop kurulumunu atlar."""


async def install_protection(
    client: BinanceLiveClient,
    state: dict[str, Any],
    plan: dict[str, Any],
    *,
    existing_algos: list[dict[str, Any]] | None = None,
) -> None:
    from . import original_v2_live
    original_plan = original_v2_live.plan_is_original(plan)
    if original_plan and plan.get("stop_loss") != plan.get("initial_stop_loss"):
        original_v2_live.pause(state, f"{plan['symbol']} ilk stop değişti")
        raise LiveExchangeError("Original V2 ilk stop değiştirilemez.", unknown_execution=True)
    if original_plan and original_v2_live.stop_repair_wait(plan):
        return  # önceki başarısız stop turundan beri 90 sn dolmadı; sıradaki tur zamanı gelince denenecek
    symbol = plan["symbol"]
    plan.setdefault("protection_state", "UNKNOWN")
    if plan.get("provenance_state") not in {"PROVISIONAL", "CONFIRMED"}:
        plan["protection_state"] = "UNKNOWN"
        return
    position_view = await live_plan_position(client, symbol)
    if position_view is None:
        plan["protection_state"] = "MISSING"
        plan["status"] = "DOLUM BEKLİYOR"
        if original_plan:
            original_v2_live.pause(state, f"{symbol} canlı dolum doğrulanamadı")
        return
    direction = position_view["direction"]
    amount = Decimal(position_view["quantity"]) * (1 if direction == "LONG" else -1)
    if not live_plan_can_mutate(plan) and not confirm_live_plan_provenance(plan, position_view):
        plan["provenance_state"] = "BROKEN"
        plan["protection_state"] = "UNKNOWN"
        state["reconciliation_required"] = True
        lock_live_execution(state, "LIVE_PROVENANCE_UNCONFIRMED", unknown=True, symbol=symbol)
        add_event(
            state,
            "OWNERSHIP_UNCERTAIN",
            f"{symbol} canlı pozisyon sahipliği doğrulanamadı; Stop kurulmadı.",
            symbol=symbol,
            plan_id=plan.get("id"),
            failures=provenance_failure_details(plan, position_view),
            reconciliation_required=True,
        )
        return
    if direction != plan["direction"]:
        if original_plan:
            original_v2_live.pause(state, f"{symbol} pozisyon yönü uyuşmuyor")
        plan["protection_state"] = "UNKNOWN"
        plan["status"] = "YÖN UYUŞMAZLIĞI"
        state["armed_until"] = 0.0
        state["auto"]["enabled"] = False
        state["auto"]["session_until"] = 0.0
        add_event(state, "PROTECTION_BLOCK", f"{symbol} yön uyuşmazlığı; koruma kurulmadı.", symbol=symbol)
        return
    if original_plan and plan.get("original_stop_close_requested"):
        # Yeniden denemeler bitti ve kapatma henüz doğrulanmadı: stop yeniden kurulmaz, kapatma (aynı emir
        # kimliğiyle, tekrar emir açmadan) her turda yeniden denenir.
        await safety_close_after_stop_failure(
            client, state, plan, symbol,
            LiveExchangeError(str(plan.get("last_error") or "Original V2 stop kurulamadı.")),
        )
        return
    common = {"algoType": "CONDITIONAL", "symbol": symbol, "side": "SELL" if amount > 0 else "BUY", "workingType": "MARK_PRICE", "priceProtect": "TRUE"}
    user_no_stop = plan_is_user_no_stop(plan) and plan.get("source") == "MANUAL"
    stop_client = plan.get("stop_client_id") if user_no_stop else plan.setdefault("stop_client_id", client_id_for("SL", plan["intent_id"]))
    try:
        if user_no_stop:
            raise _SkipStop()
        stop_result = await install_verified_stop(client, state, plan, {**common, "type": "STOP_MARKET", "triggerPrice": plan["stop_loss"], "closePosition": "true", "clientAlgoId": stop_client}, existing_algos)
        plan["stop_algo_id"] = int(stop_result.get("algoId") or 0) or None
        if not plan["stop_algo_id"]:
            raise LiveExchangeError("Stop yanıtında emir kimliği yok; koruma doğrulanamadı.", unknown_execution=True)
        if original_plan:
            original_v2_live.clear_stop_failures(plan)
    except _SkipStop:
        add_event(state, "NO_STOP_POSITION", f"{symbol} kullanıcı isteğiyle STOPSUZ açıldı; yalnız TP emirleri kuruluyor.", symbol=symbol, plan_id=plan.get("id"))
    except LiveExchangeError as exc:
        if original_plan and not original_v2_live.record_stop_failure(state, plan, symbol, sanitized_exception_message(exc)):
            raise  # yeni tur 90 sn sonra; pozisyon açık kalır, yeni girişler kilitli
        await log_event(getattr(client.application.state, "db_pool", None) if client.application is not None else None, build_error_event(
            source="backend", service="trading_engine", kind="ProtectionError", code="STOP_LOSS_FAILED", message=str(exc), severity="CRITICAL",
            user_id=((state.get("live_session_authorization") or {}).get("user_id")), context={"exchange":"BINANCE","symbol":symbol,"direction":direction,"order_type":"STOP_MARKET","quantity":decimal_text(abs(amount)),"price":plan.get("stop_loss"),"bot":"V25"},
            details={"exchange_code":exc.exchange_code,"response_time_ms":None,"attempt":plan.get("stop_install_attempts", 1),"order_id":stop_client},
        ))
        await safety_close_after_stop_failure(client, state, plan, symbol, exc)
        return
    if entry_remainder_needs_settlement(plan):
        # closePosition protects late fills while the exact entry remainder is cancelled.
        plan["entry_remainder_pending"] = True
        plan["protection_ids"] = [plan["stop_algo_id"]] if plan.get("stop_algo_id") else []
        persist_state(state)
        try:
            await settle_live_entry_remainder(client, state, plan)
            position_view = await confirmed_settled_position(client, state, plan)
            amount = Decimal(position_view["quantity"]) * (1 if direction == "LONG" else -1)
        except LiveExchangeError as exc:
            record_entry_remainder_uncertain(state, plan, exc)
            raise LiveExchangeError("Giriş kalanının iptali/doğrulaması tamamlanamadı; yeni girişler kilitlendi.", exchange_code=exc.exchange_code, unknown_execution=True) from exc
    if original_plan:
        await original_v2_live.audit_fill(state, plan, position_view)
        await original_v2_live.install_targets(client, state, plan, position_view, existing_algos)
        return
    if plan.get("source") == "MANUAL" and not user_no_stop and await manual_fill_risk_audit(client, state, plan, position_view):
        return
    try:
        if plan.get("min_notional") is None or plan.get("order_type") == "LIMIT":
            rules = await live_symbol_rules(client, symbol, "MARKET")
            step, min_qty, min_notional = rules["step"], rules["min_qty"], rules["min_notional"]
            if plan.get("order_type") != "LIMIT":
                plan["min_notional"] = decimal_text(min_notional)
        else:
            step, min_qty, min_notional = (Decimal(str(plan[key])) for key in ("step", "min_qty", "min_notional"))
        mark_price = Decimal(str(position_view.get("mark_price")))
    except (KeyError, TypeError, ValueError, ArithmeticError) as exc:
        raise LiveExchangeError("Canlı TP miktar/notional kuralları veya mark fiyatı okunamadı.", http_status=422) from exc
    if not all(value.is_finite() for value in (step, min_qty, min_notional, mark_price)) or step <= 0 or min_qty < 0 or min_notional < 0 or mark_price <= 0:
        raise LiveExchangeError("Canlı TP miktar/notional kuralları veya mark fiyatı geçersiz.", http_status=422)
    ids: list[int] = [plan["stop_algo_id"]] if plan.get("stop_algo_id") else []
    monitoring: list[str] = []
    no_targets = bool(plan.get("no_targets")) and plan.get("source") == "MANUAL"
    if no_targets:
        # Kullanıcı bilerek hedefsiz açtı: kâr hedefi emri kurulmaz; Stop (varsa) tek koruma olarak kalır.
        if plan.get("tp_protection_state") != "NO_TARGETS":
            add_event(state, "NO_TARGET_POSITION", f"{symbol} kullanıcı isteğiyle HEDEFSİZ açıldı; TP emri kurulmadı.", symbol=symbol, plan_id=plan.get("id"))
    else:
        combined_partial = floor_step(abs(amount) * plan_tp1_fraction(plan), step)
        if combined_partial > 0 and combined_partial >= min_qty and combined_partial * mark_price >= min_notional:
            key = client_id_for("TP12", plan["intent_id"])
            try:
                result = await post_entry_protection_algo(client, {**common, "type": "TAKE_PROFIT_MARKET", "workingType": TARGET_WORKING_TYPE, "triggerPrice": plan["targets"][0], "quantity": decimal_text(combined_partial), "reduceOnly": "true", "clientAlgoId": key}, existing_algos)
                if result.get("algoId"):
                    ids.append(int(result["algoId"]))
                    plan["tp12_algo_id"] = int(result["algoId"])
                    plan["tp12_client_id"] = key
                else:
                    monitoring.extend(["TP1", "TP2"])
            except LiveExchangeError as exc:
                if existing_algos is not None and exc.unknown_execution:
                    record_protection_ownership_uncertain(state, plan, "ENTRY_TP_IDENTITY_UNKNOWN")
                    persist_state(state)
                    raise
                await log_event(getattr(client.application.state, "db_pool", None) if client.application is not None else None, build_error_event(
                    source="backend", service="trading_engine", kind="ProtectionError", code="ORDER_REJECTED", message="Partial take-profit protection was rejected.", severity="ERROR",
                    user_id=((state.get("live_session_authorization") or {}).get("user_id")), context={"exchange":"BINANCE","symbol":symbol,"direction":direction,"order_type":"TAKE_PROFIT_MARKET","quantity":decimal_text(combined_partial),"price":plan["targets"][0],"bot":"V25"}, details={"attempt":1},
                ))
                monitoring.extend(["TP1", "TP2"])
        else:
            monitoring.extend(["TP1", "TP2"])
        if plan.get("source") == "MANUAL" and plan.get("tp12_algo_id") and "TP1" not in monitoring:
            tp2_id = await install_manual_tp2(client, state, plan, common, abs(amount), step, min_qty, min_notional, mark_price, existing_algos)
            if tp2_id:
                ids.append(tp2_id)
        try:
            result = await post_entry_protection_algo(client, {**common, "type": "TAKE_PROFIT_MARKET", "workingType": TARGET_WORKING_TYPE, "triggerPrice": plan["targets"][2], "closePosition": "true", "clientAlgoId": client_id_for("TP3", plan["intent_id"])}, existing_algos)
            if result.get("algoId"):
                ids.append(int(result["algoId"]))
            else:
                monitoring.append("TP3")
        except LiveExchangeError as exc:
            if existing_algos is not None and exc.unknown_execution:
                record_protection_ownership_uncertain(state, plan, "ENTRY_TP_IDENTITY_UNKNOWN")
                persist_state(state)
                raise
            await log_event(getattr(client.application.state, "db_pool", None) if client.application is not None else None, build_error_event(
                source="backend", service="trading_engine", kind="ProtectionError", code="ORDER_REJECTED", message=str(exc), severity="ERROR",
                user_id=((state.get("live_session_authorization") or {}).get("user_id")), context={"exchange":"BINANCE","symbol":symbol,"direction":direction,"order_type":"TAKE_PROFIT_MARKET","price":plan["targets"][2],"bot":"V25"}, details={"attempt":1},
            ))
            monitoring.append("TP3")
    plan.update({
        "protection_ids": ids,
        "monitoring_targets": monitoring,
        "monitoring_targets_persisted_at": now_iso() if monitoring else plan.get("monitoring_targets_persisted_at"),
        "monitoring_targets_exchange_backed": not monitoring,
        "tp_protection_state": "NO_TARGETS" if no_targets else "UNPROTECTED" if monitoring else "EXCHANGE_BACKED",
        "protected_at": now_iso(),
        "protection_state": "MATCHED" if user_no_stop or (plan.get("stop_algo_id") and not monitoring) else "MISSING",
        "status": (
            ("STOPSUZ · HEDEFSİZ" if user_no_stop else "KORUMA AKTİF") if no_targets
            else ("STOPSUZ · TP AKTİF" if not monitoring else "STOPSUZ · TP KORUMASIZ (İZLEME)") if user_no_stop
            else "KORUMA AKTİF" if not monitoring else "STOP AKTİF · TP KORUMASIZ (İZLEME)"
        ),
        "entry_remainder_pending": False,
    })
    add_event(state, "PROTECTION_ACTIVE", (
        f"{symbol} HEDEFSİZ pozisyon; yalnız Stop korumada." if no_targets and not user_no_stop
        else f"{symbol} STOPSUZ ve HEDEFSİZ pozisyon; borsada koruma emri yok (kullanıcı isteği)." if no_targets
        else f"{symbol} STOPSUZ pozisyon; TP emirleri kuruldu (stop yok)." if user_no_stop and not monitoring
        else f"{symbol} Stop doğrulandı; TP emirleri borsada kuruldu." if not monitoring
        else f"{symbol} Stop doğrulandı; TP KORUMASIZ (yalnız izleme)."
    ), symbol=symbol)
    if monitoring:
        add_event(state, "TP_MONITORING_PERSISTED", f"{symbol} {','.join(monitoring)} TP KORUMASIZ: miktar/notional veya emir kabulü yetersiz. İzleme kaydı otomatik fallback kapanışı yapmaz; Stop korunuyor.", symbol=symbol, plan_id=plan.get("id"), monitoring_targets=list(monitoring))
    persist_state(state)


def _truthy(value: Any) -> bool:
    return value is True or str(value).strip().lower() == "true"


def _stream_event_seen(state: dict[str, Any], exchange_event_id: str) -> bool:
    return any(item.get("exchange_event_id") == exchange_event_id for item in state.get("events", []))


def retire_superseded_plan(state: dict[str, Any], plan: dict[str, Any], position: dict[str, Any] | None) -> bool:
    """Eski, kapanmamış görünen plan aynı sembolde ters yönlü yeni pozisyona takılı kalmasın.

    Borsadaki pozisyonun yönü bu planla tutmuyor VE aynı sembolde yönü pozisyonla tutan başka aktif plan varsa, bu plan
    eski bir işlemden kalmıştır: KAPANDI işaretlenir (borsaya emir gönderilmez). Eşleşen başka plan yoksa hiçbir şey
    yapılmaz; yön uyuşmazlığı korumada görünür kalır (uydurma yok)."""
    if position is None:
        return False
    position_direction = str(position.get("direction") or "").upper()
    plan_direction = str(plan.get("direction") or "").upper()
    if position_direction not in {"LONG", "SHORT"} or plan_direction == position_direction:
        return False
    symbol = str(plan.get("symbol") or "").upper()
    successor = next((
        other for other in state.get("plans", {}).values()
        if isinstance(other, dict) and other is not plan and other.get("status") not in {"KAPANDI", "İPTAL"}
        and str(other.get("symbol") or "").upper() == symbol and str(other.get("direction") or "").upper() == position_direction
    ), None)
    if successor is None:
        return False
    plan["status"] = "KAPANDI"
    plan["close_reason"] = "SUPERSEDED"
    plan["protection_state"] = "UNKNOWN"
    plan["closed_at"] = now_iso()
    add_event(state, "LIVE_PLAN_SUPERSEDED", f"{symbol} eski {plan_direction} planı kapandı sayıldı; borsadaki {position_direction} pozisyon yeni plana ait.",
              symbol=symbol, plan_id=plan.get("id"), successor_plan_id=successor.get("id"))
    return True


def retire_orphan_broken_plan(state: dict[str, Any], plan: dict[str, Any], position: dict[str, Any] | None) -> bool:
    """Sahipliği doğrulanamayan (BROKEN) ve borsada pozisyonu OLMAYAN plan, canlı kilidi sürekli kapatmasın.

    Her koruma turunda böyle bir plan lock_live_execution çağırıp izni (armed_until) sıfırlıyordu; kullanıcı izin verse bile
    ~10 sn içinde "24 saatlik kilit kapalı" oluyordu. Korunacak pozisyon yoksa plan KAPANDI sayılır (borsaya emir gitmez).
    Dolum bekleyen ya da kalan girişi süren planlara dokunulmaz."""
    if position is not None:
        return False
    if plan.get("provenance_state") not in {"BROKEN", "NO_PROVENANCE"}:
        return False
    if plan.get("status") == "DOLUM BEKLİYOR" or plan.get("entry_remainder_pending"):
        return False
    symbol = str(plan.get("symbol") or "").upper()
    plan["status"] = "KAPANDI"
    plan["close_reason"] = "STALE_NO_POSITION"
    plan["protection_state"] = "UNKNOWN"
    plan["closed_at"] = now_iso()
    add_event(state, "LIVE_PLAN_STALE_RETIRED", f"{symbol} planı sahipliği doğrulanamıyordu ve borsada pozisyonu yok; kapandı sayıldı (izin kilidi artık bu plan yüzünden kapanmaz).",
              symbol=symbol, plan_id=plan.get("id"))
    return True


def _active_plan_for_symbol(state: dict[str, Any], symbol: str, side: str | None = None) -> dict[str, Any] | None:
    terminal = {"KAPANDI", "İPTAL"}
    return next(
        (
            plan for plan in state.get("plans", {}).values()
            if plan.get("symbol") == symbol and plan.get("status") not in terminal
            and (side is None or hedge_side(plan) == side)
        ),
        None,
    )


def process_live_stream_event(state: dict[str, Any], payload: dict[str, Any]) -> bool:
    """Record only V25-owned order events; account-risk events always fail closed."""
    stream = state["stream"]
    stream.update({"status": "CANLI", "transport": "BINANCE USER STREAM", "last_event": now_iso(), "last_error": None})
    stream["event_count"] = int(stream.get("event_count") or 0) + 1
    event_type = str(payload.get("e") or "")
    event_time = payload.get("E", payload.get("T", 0))

    if event_type == "MARGIN_CALL":
        from . import original_v2_live
        if original_v2_live.running(state):
            original_v2_live.pause(state, "Binance marjin çağrısı")
        exchange_event_id = f"margin-{event_time}"
        if _stream_event_seen(state, exchange_event_id):
            return False
        state["armed_until"] = 0.0
        state["auto"]["enabled"] = False
        state["auto"]["session_until"] = 0.0
        state["auto"]["last_decision"] = "Binance marjin çağrısı bildirdi; yeni girişler kilitlendi."
        add_event(
            state,
            "LIVE_MARGIN_CALL",
            "Binance marjin çağrısı bildirdi; V25 yeni girişleri kilitledi. Hesabı derhal kontrol edin.",
            exchange_event_id=exchange_event_id,
        )
        return True

    if event_type == "ORDER_TRADE_UPDATE":
        order = payload.get("o") if isinstance(payload.get("o"), dict) else {}
        symbol = str(order.get("s") or "").upper()
        client_id = str(order.get("c") or "")
        side = hedge_side({"position_side": order.get("ps")})
        plan = _active_plan_for_symbol(state, symbol, side)
        # Hedge modunda Binance reduceOnly (R) göndermez: kendi tarafını kapatan emir azaltan emirdir.
        closing = bool(side) and str(order.get("S") or "").upper() == ("SELL" if side == "LONG" else "BUY")
        belongs_to_v25 = client_id.startswith(LIVE_CLIENT_PREFIX) or bool(plan and (_truthy(order.get("R")) or closing))
        if not belongs_to_v25:
            return False
        execution = str(order.get("x") or "UPDATE")
        status = str(order.get("X") or "UPDATE")
        order_id = int(order.get("i") or 0)
        exchange_event_id = f"order-{event_time}-{order_id}-{execution}-{status}-{order.get('t', '')}"
        if _stream_event_seen(state, exchange_event_id):
            return False
        if plan and order_id:
            known = plan.setdefault("exchange_order_ids", [])
            if order_id not in known:
                known.append(order_id)
        if plan and execution == "TRADE" and (_truthy(order.get("R")) or closing):
            reason = close_reason_for_client_id(plan, client_id)
            if reason != "UNKNOWN":
                plan["close_reason"] = reason
        realized = float(order.get("rp") or 0)
        add_event(
            state,
            "LIVE_FILL" if execution == "TRADE" else "LIVE_ORDER_UPDATE",
            f"{symbol} {execution} · {status}",
            symbol=symbol,
            status=status,
            side=order.get("S"),
            price=float(order.get("ap") or order.get("L") or order.get("p") or 0),
            quantity=float(order.get("z") or order.get("l") or order.get("q") or 0),
            realized_pnl_fill=realized,
            reduce_only=_truthy(order.get("R")),
            client_order_id=client_id,
            exchange_order_id=order_id or None,
            exchange_event_id=exchange_event_id,
        )
        from . import original_v2_live
        if plan and original_v2_live.plan_is_original(plan) and status == "REJECTED":
            original_v2_live.pause(state, f"{symbol} emir reddedildi")
        return True

    if event_type == "ALGO_UPDATE":
        order = payload.get("o") if isinstance(payload.get("o"), dict) else payload.get("a", {})
        order = order if isinstance(order, dict) else {}
        symbol = str(order.get("s") or order.get("symbol") or "").upper()
        client_id = str(order.get("caid") or order.get("clientAlgoId") or order.get("c") or "")
        if not client_id.startswith(LIVE_CLIENT_PREFIX) and _active_plan_for_symbol(state, symbol) is None:
            return False
        status = str(order.get("X") or order.get("algoStatus") or order.get("status") or "UPDATE")
        from . import original_v2_live
        affected = _active_plan_for_symbol(state, symbol)
        if affected and original_v2_live.plan_is_original(affected) and status == "REJECTED":
            original_v2_live.pause(state, f"{symbol} Stop/TP {status}")
        algo_id = order.get("aid", order.get("algoId", ""))
        exchange_event_id = f"algo-{event_time}-{algo_id}-{status}"
        if _stream_event_seen(state, exchange_event_id):
            return False
        add_event(
            state,
            "LIVE_ALGO_UPDATE",
            f"{symbol} Stop/TP koruması · {status}",
            symbol=symbol or None,
            status=status,
            exchange_event_id=exchange_event_id,
        )
        return True

    if event_type == "listenKeyExpired":
        from . import original_v2_live
        if original_v2_live.running(state):
            original_v2_live.pause(state, "Binance kullanıcı akışı sona erdi")
        exchange_event_id = f"expired-{event_time}"
        if not _stream_event_seen(state, exchange_event_id):
            add_event(
                state,
                "LIVE_STREAM_EXPIRED",
                "Binance canlı kullanıcı akışı süresi doldu; yeni listenKey ile yeniden bağlanılıyor.",
                exchange_event_id=exchange_event_id,
            )
        return True
    return False


def manual_limit_entry_filled(state: dict[str, Any], payload: dict[str, Any]) -> str | None:
    """Kullanıcı akışında MANUEL LIMIT giriş emrimiz TAMAMEN dolduysa sembolü döner (yoksa None).

    Kısmi dolumda tetiklemez: kısmi dolum davranışı (kalanın iptali vb.) eskisi gibi normal döngüde kalır.
    """
    if not isinstance(payload, dict) or payload.get("e") != "ORDER_TRADE_UPDATE":
        return None
    order = payload.get("o") if isinstance(payload.get("o"), dict) else {}
    if str(order.get("x") or "") != "TRADE" or str(order.get("X") or "") != "FILLED":
        return None
    client_id = str(order.get("c") or "")
    symbol = str(order.get("s") or "").upper()
    if not client_id.startswith(LIVE_CLIENT_PREFIX) or not symbol:
        return None
    for plan in state.get("plans", {}).values():
        if (
            isinstance(plan, dict)
            and plan.get("source") == "MANUAL"
            and str(plan.get("order_type") or "").upper() == "LIMIT"
            and plan.get("status") == "DOLUM BEKLİYOR"
            and str(plan.get("symbol") or "").upper() == symbol
            and str(plan.get("entry_client_order_id") or "") == client_id
        ):
            return symbol
    return None


def schedule_grid_instant_protection(application: Any, payload: Any) -> asyncio.Task | None:
    """Kullanıcı akışında grid dolumu/stop tetiği: grid korumasını 5 sn'lik turu beklemeden günceller (ayrı görev; akışı
    bekletmez). Grid çalıştırıcısı yoksa ya da olay grid'e ait değilse hiçbir şey yapmaz."""
    from . import grid_live
    client_id = grid_live.grid_stream_client_id(payload)
    runner = getattr(getattr(application, "state", None), "live_grid_runner", None)
    if client_id is None or runner is None:
        return None
    task = asyncio.create_task(runner.protect_from_stream(client_id))
    _EARLY_PROTECTION_TASKS.add(task)
    task.add_done_callback(_EARLY_PROTECTION_TASKS.discard)
    return task


EARLY_PROTECTION_POSITION_CHECKS = 4
_EARLY_PROTECTION_TASKS: set[asyncio.Task[Any]] = set()
EARLY_PROTECTION_CHECK_DELAY_SECONDS = 1.0


async def early_protection_reconcile(application: Any, credentials: tuple[str, str], symbol: str) -> bool:
    """LIMIT dolumundan hemen sonra korumayı kurmak için normal uzlaştırmayı BİR KEZ erken çalıştırır.

    Yeni emir yolu yok: aynı reconcile() (Stop + hedefler) kilit altında çalışır. Pozisyon borsada
    görünmeden çalışmaz (dolum ile pozisyon kaydı arasındaki gecikmede planı yanlışlıkla "kapandı"
    saymamak için). Her hata yutulur; 10 saniyelik normal döngü yedek olarak aynen devam eder.
    """
    try:
        client = client_for_with_credentials(application, credentials)
        for _ in range(EARLY_PROTECTION_POSITION_CHECKS):
            await asyncio.sleep(EARLY_PROTECTION_CHECK_DELAY_SECONDS)
            if await live_plan_position(client, symbol) is not None:
                break
        else:
            return False
        state = application.state.v25_execution
        async with state["lock"]:
            await reconcile(application, credentials=credentials)
        add_event(state, "EARLY_PROTECTION_RECONCILE", f"{symbol} LIMIT giriş doldu; koruma beklemeden kuruldu.", symbol=symbol)
        persist_state(state)
        return True
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        logger.warning("EARLY_PROTECTION_RECONCILE_FAILED symbol=%s error=%s", symbol, type(exc).__name__)
        return False


async def live_user_stream_loop(application: Any) -> None:
    """Prefer Binance's ordered private stream and retain REST reconciliation as backup."""
    state = application.state.v25_execution
    while True:
        listen_key = ""
        client: BinanceLiveClient | None = None
        try:
            credentials = await live_stream_credentials(application, state)
            if not usable_live_credentials(credentials):
                state["stream"].update({"status": "ANAHTAR BEKLİYOR", "transport": "REST UZLAŞTIRMA"})
                await asyncio.sleep(5)
                continue
            client = client_for_with_credentials(application, credentials)
            response = await client.api_key_request("POST", "/fapi/v1/listenKey")
            listen_key = str((response or {}).get("listenKey") or "")
            if not listen_key:
                raise LiveExchangeError("Binance canlı kullanıcı akışı anahtarı alınamadı.")
            state["stream"].update({"status": "BAĞLANIYOR", "transport": "BINANCE USER STREAM", "last_error": None})
            url = f"{LIVE_WS_BASE}/ws/{listen_key}"
            async with websockets.connect(url, ping_interval=20, ping_timeout=20, close_timeout=5, max_queue=512) as socket:
                state["stream"].update({"status": "CANLI", "transport": "BINANCE USER STREAM", "last_event": now_iso()})
                add_event(state, "LIVE_STREAM_CONNECTED", "Binance canlı emir ve pozisyon kullanıcı akışı bağlandı.")
                persist_state(state)
                last_keepalive = time.monotonic()
                while True:
                    try:
                        raw = await asyncio.wait_for(socket.recv(), timeout=30)
                        if isinstance(raw, bytes):
                            raw = raw.decode("utf-8")
                        payload = json.loads(raw)
                        if isinstance(payload, dict):
                            if not await background_authorization_active(application, state):
                                break
                            async with state["lock"]:
                                filled_symbol = manual_limit_entry_filled(state, payload)
                                changed = process_live_stream_event(state, payload)
                                if changed:
                                    persist_state(state)
                            schedule_grid_instant_protection(application, payload)
                            if filled_symbol:
                                # Manuel LIMIT doldu: korumayı 10 sn beklemeden kur (ayrı görev; akışı bekletmez).
                                early = asyncio.create_task(early_protection_reconcile(application, credentials, filled_symbol))
                                _EARLY_PROTECTION_TASKS.add(early)
                                early.add_done_callback(_EARLY_PROTECTION_TASKS.discard)
                            if payload.get("e") == "listenKeyExpired":
                                break
                    except asyncio.TimeoutError:
                        pass
                    if time.monotonic() - last_keepalive >= 45 * 60:
                        await client.api_key_request("PUT", "/fapi/v1/listenKey")
                        last_keepalive = time.monotonic()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            await log_event(getattr(application.state, "db_pool", None), build_error_event(
                source="backend", service="live_trading", kind=type(exc).__name__, code="EXCHANGE_DOWN", message=str(exc), severity="ERROR",
                user_id=((state.get("live_session_authorization") or {}).get("user_id")), context={"exchange":"BINANCE","bot":"V25","stream":"USER_STREAM"}, details={"attempt":int(state["stream"].get("reconnect_count") or 0) + 1},
            ))
            state["stream"]["reconnect_count"] = int(state["stream"].get("reconnect_count") or 0) + 1
            state["stream"].update({
                "status": "YENİDEN BAĞLANIYOR",
                "transport": "REST UZLAŞTIRMA",
                "last_error": str(exc)[:220],
            })
            add_event(state, "LIVE_STREAM_RECONNECT", "Canlı kullanıcı akışı kesildi; REST uzlaştırması açık ve yeniden bağlantı deneniyor.")
            from . import original_v2_live
            if original_v2_live.running(state):
                original_v2_live.pause(state, "Binance LIVE kullanıcı akışı bağlantısı kesildi")
            persist_state(state)
            await asyncio.sleep(min(30, 2 + int(state["stream"]["reconnect_count"])))
        finally:
            if listen_key and client is not None and not asyncio.current_task().cancelling():
                try:
                    await client.api_key_request("DELETE", "/fapi/v1/listenKey")
                except Exception:
                    pass


async def live_stream_credentials(application: Any, state: dict[str, Any]) -> tuple[str, str]:
    """Resolve the active supervised vault session for the private Binance stream."""
    return await auto_session_credentials(application, state)


def _iso_epoch_ms(value: Any) -> int:
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return int(parsed.timestamp() * 1000)
    except (TypeError, ValueError, OverflowError):
        return int(time.time() * 1000) - 24 * 60 * 60 * 1000


async def verified_plan_pnl(client: BinanceLiveClient, plan: dict[str, Any], *, symbol_fallback: bool = False) -> dict[str, Any]:
    """Rebuild a closed plan's trade PnL from official account trades.

    Funding payments are intentionally reported separately by Binance and are
    not represented here.  If the trade history cannot prove the close, the
    live entry gate stays locked rather than assuming zero PnL.
    """
    start_ms = max(_iso_epoch_ms(plan.get("created_at")) - 60_000, int(time.time() * 1000) - 180 * 24 * 60 * 60 * 1000)
    now_ms = int(time.time() * 1000)
    window_ms = 6 * 24 * 60 * 60 * 1000 + 23 * 60 * 60 * 1000
    rows: list[dict[str, Any]] = []
    normal_history: list[dict[str, Any]] = []
    algo_history: list[dict[str, Any]] = []
    cursor = start_ms
    while cursor <= now_ms:
        end = min(now_ms, cursor + window_ms)
        trades_payload, normal_payload, algo_payload = await asyncio.gather(
            client.signed(
                "GET", "/fapi/v1/userTrades",
                {"symbol": plan["symbol"], "startTime": cursor, "endTime": end, "limit": 1000},
            ),
            client.signed(
                "GET", "/fapi/v1/allOrders",
                {"symbol": plan["symbol"], "startTime": cursor, "endTime": end, "limit": 1000},
            ),
            client.signed(
                "GET", "/fapi/v1/allAlgoOrders",
                {"symbol": plan["symbol"], "startTime": cursor, "endTime": end, "limit": 1000},
            ),
        )
        rows.extend(item for item in response_rows(trades_payload) if isinstance(item, dict))
        normal_history.extend(item for item in response_rows(normal_payload) if isinstance(item, dict))
        algo_history.extend(item for item in response_rows(algo_payload) if isinstance(item, dict))
        cursor = end + 1

    known_ids = {int(value) for value in plan.get("exchange_order_ids", []) if str(value).isdigit()}
    if plan.get("entry_order_id"):
        known_ids.add(int(plan["entry_order_id"]))
    expected_normal_clients = {
        str(value) for value in [plan.get("entry_client_order_id"), *plan.get("close_client_order_ids", [])]
        if value
    }
    expected_algo_clients = {
        str(value) for value in [
            plan.get("stop_client_id"),
            client_id_for("TP1", str(plan.get("intent_id") or "")),
            client_id_for("TP2", str(plan.get("intent_id") or "")),
            client_id_for("TP3", str(plan.get("intent_id") or "")),
            *smart_guard_client_ids(plan),
        ] if value
    }
    known_algo_ids = {int(value) for value in plan.get("protection_ids", []) if str(value).isdigit()}
    for item in normal_history:
        if str(item.get("clientOrderId") or "") in expected_normal_clients and str(item.get("orderId") or "").isdigit():
            known_ids.add(int(item["orderId"]))
    for item in algo_history:
        if (
            str(item.get("clientAlgoId") or "") in expected_algo_clients
            or (str(item.get("algoId") or "").isdigit() and int(item["algoId"]) in known_algo_ids)
        ):
            actual_order_id = str(item.get("actualOrderId") or "")
            if actual_order_id.isdigit():
                known_ids.add(int(actual_order_id))
    close_side = "SELL" if plan.get("direction") == "LONG" else "BUY"
    selected = [item for item in rows if int(item.get("orderId") or 0) in known_ids]
    close_rows = [item for item in selected if str(item.get("side") or "").upper() == close_side]
    attribution = "ORDER_IDS"
    if not close_rows and symbol_fallback:
        # Kapanış, planın kendi emir kimliğiyle değil dışarıdan (Binance uygulaması, "dış pozisyonu kapat") yapılmış olabilir.
        # Bu sembolde başka plan yokken, planın açıldığından beri kapanış yönündeki hesap işlemleri kapanış sayılır.
        since = _iso_epoch_ms(plan.get("created_at")) - 60_000
        window = [item for item in rows if str(item.get("time") or "").isdigit() and int(item["time"]) >= since]
        window_close = [item for item in window if str(item.get("side") or "").upper() == close_side]
        if window_close:
            selected, close_rows, attribution = window, window_close, "SYMBOL_WINDOW"
    if not close_rows:
        raise LiveExchangeError("Binance işlem geçmişi V25'e ait kapanış dolumunu henüz kimlikle doğrulamadı.")
    entry_side = "BUY" if plan.get("direction") == "LONG" else "SELL"
    entry_rows = [item for item in selected if str(item.get("side") or "").upper() == entry_side]
    opened_at = None
    entry_times = [int(item.get("time")) for item in entry_rows if str(item.get("time") or "").isdigit()]
    if entry_times:
        opened_at = datetime.fromtimestamp(min(entry_times) / 1000, timezone.utc).isoformat()
    exit_notional = Decimal("0")
    exit_quantity = Decimal("0")
    for item in close_rows:
        try:
            price = Decimal(str(item.get("price")))
            quantity = Decimal(str(item.get("qty")))
        except (TypeError, ValueError, ArithmeticError):
            continue
        if price.is_finite() and quantity.is_finite() and price > 0 and quantity > 0:
            exit_notional += price * quantity
            exit_quantity += quantity
    exit_price = round(float(exit_notional / exit_quantity), 8) if exit_quantity > 0 else None
    gross = sum(Decimal(str(item.get("realizedPnl") or "0")) for item in close_rows)
    commission_usdt = sum(
        Decimal(str(item.get("commission") or "0"))
        for item in selected
        if str(item.get("commissionAsset") or "").upper() == "USDT"
    )
    non_usdt_commission = sorted({
        str(item.get("commissionAsset") or "").upper()
        for item in selected
        if item.get("commissionAsset") and str(item.get("commissionAsset") or "").upper() != "USDT"
    })
    observation.emit("fills", intent_id=str(plan.get("intent_id") or ""),
                     expected_entry=plan.get("entry_price"), initial_risk_usdt=plan.get("initial_risk_usdt"),
                     entries=entry_rows, close_rows=close_rows, commission_rows=selected,
                     gross_pnl=float(gross), commission_usdt=float(commission_usdt),
                     commission_complete=not non_usdt_commission)
    try:
        # Yalnız kayıt (Original V2): zaten çekilmiş dolum ve emir geçmişini işlem kimliğiyle günlüğe yazar.
        from . import original_v2_live as _original_live
        if _original_live.plan_is_original(plan):
            from . import original_v2_record
            original_v2_record.publish_close(plan, entry_rows, close_rows, selected, algo_history, client_id_for)
    except Exception:  # noqa: BLE001 - kayıt PnL doğrulamasını asla bozmaz
        pass
    return {
        "gross_realized_pnl": round(float(gross), 8),
        "commission_usdt": round(float(commission_usdt), 8),
        "realized_pnl": round(float(gross - commission_usdt), 8),
        "trade_count": len(selected),
        "exit_price": exit_price,
        "opened_at": opened_at,
        "non_usdt_commission_assets": non_usdt_commission,
        "funding_included": False,
        "attribution": attribution,
    }


def smart_guard_client_ids(plan: dict[str, Any]) -> set[str]:
    """Akıllı Kâr Koruma geçici stop kimlikleri (her kuşak ayrı kimlik; kayıtta tutulur)."""
    guard = plan.get("smart_guard") if isinstance(plan, dict) else None
    ids = guard.get("client_ids") if isinstance(guard, dict) else None
    found = {str(value) for value in ids or [] if value}
    # Stop değiştirirken kısa süre kurulan köprü stopu da aynı şekilde "bize ait geçici koruma" sayılır:
    # sahiplik temizliğine girer, asıl Stop sınıflandırmasını belirsizleştirmez.
    bridge = plan.get("stop_bridge_client_ids") if isinstance(plan, dict) else None
    found.update(str(value) for value in bridge or [] if value)
    return found


def close_reason_for_intent(intent: str) -> str:
    value = str(intent or "").lower()
    if value.startswith("manual-close-"):
        return "MANUAL"
    if value.startswith("manual-target-"):
        return "TARGET"
    if value.startswith("smartexit-"):
        return "SMART_EXIT"
    if value.startswith("protection-"):
        return "STOP"
    if value.startswith("fillrisk-"):
        return "FILL_RISK"
    if value.startswith("emergency-close-"):
        return "EMERGENCY"
    return "UNKNOWN"


def close_reason_for_client_id(plan: dict[str, Any], client_id: str) -> str:
    value = str(client_id or "")
    if value == str(plan.get("stop_client_id") or ""):
        return "STOP"
    if value and value in {str(item) for item in plan.get("stop_bridge_client_ids") or []}:
        return "STOP"
    if value and value in smart_guard_client_ids(plan):
        return "SMART_STOP"
    for index in range(1, 4):
        if value == client_id_for(f"TP{index}", str(plan.get("intent_id") or "")):
            return f"TP{index}"
    return "UNKNOWN"


async def settle_closed_plan(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any]) -> None:
    plan_id = str(plan.get("id") or "")
    verified = next(
        (item for item in state.get("events", []) if item.get("kind") == "LIVE_POSITION_CLOSED" and item.get("plan_id") == plan_id),
        None,
    )
    if verified:
        plan.update({
            "status": "KAPANDI",
            "pnl_verified": True,
            "closed_at": verified.get("created_at"),
            "realized_pnl": verified.get("realized_pnl"),
            "exit_price": verified.get("exit_price"),
            "opened_at": verified.get("opened_at"),
            "close_reason": verified.get("close_reason") or plan.get("close_reason") or "UNKNOWN",
            "r_multiple": calculate_r_multiple(verified.get("realized_pnl"), plan.get("initial_risk_usdt")),
        })
        review = write_trade_review(state)
        if review:
            add_event(state, "TRADE_REVIEW_GENERATED", "4USDT ve MUBARAKUSDT için doğrulanmış canlı işlem inceleme raporu oluşturuldu.", **review)
        return
    sole_plan_for_symbol = not any(
        other is not plan and isinstance(other, dict) and other.get("symbol") == plan.get("symbol")
        and other.get("status") not in {"KAPANDI", "İPTAL"}
        for other in state.get("plans", {}).values()
    )
    old_enough = time.time() * 1000 - _iso_epoch_ms(plan.get("created_at")) > 120_000
    try:
        if sole_plan_for_symbol and old_enough and plan.get("pnl_verified") is False:
            result = await verified_plan_pnl(client, plan, symbol_fallback=True)
        else:
            result = await verified_plan_pnl(client, plan)
    except LiveExchangeError as exc:
        plan.update({"status": "PNL DOĞRULANIYOR", "pnl_verified": False, "pnl_verification_error": str(exc)[:220], "r_multiple": None})
        state["armed_until"] = 0.0
        state["auto"]["enabled"] = False
        state["auto"]["session_until"] = 0.0
        if not any(item.get("kind") == "LIVE_POSITION_CLOSED_UNVERIFIED" and item.get("plan_id") == plan_id for item in state.get("events", [])):
            add_event(
                state,
                "LIVE_POSITION_CLOSED_UNVERIFIED",
                f"{plan['symbol']} pozisyonu kapalı; kesin PnL doğrulanana kadar yeni girişler kilitlendi.",
                symbol=plan["symbol"],
                plan_id=plan_id,
            )
        return
    close_reason = plan.get("close_reason") or "UNKNOWN"
    r_multiple = calculate_r_multiple(result["realized_pnl"], plan.get("initial_risk_usdt"))
    plan.update({"status": "KAPANDI", "closed_at": now_iso(), "pnl_verified": True, "close_reason": close_reason, **result, "r_multiple": r_multiple})
    add_event(
        state,
        "LIVE_POSITION_CLOSED",
        f"{plan['symbol']} tracked pozisyon kapandı; net işlem PnL {result['realized_pnl']:+.4f} USDT (funding hariç).",
        symbol=plan["symbol"],
        plan_id=plan_id,
        close_reason=close_reason,
        initial_risk_usdt=plan.get("initial_risk_usdt"),
        r_multiple=r_multiple,
        **result,
    )
    review = write_trade_review(state)
    if review:
        add_event(state, "TRADE_REVIEW_GENERATED", "4USDT ve MUBARAKUSDT için doğrulanmış canlı işlem inceleme raporu oluşturuldu.", **review)


def recover_plan_from_intent(intent_id: str, intent: dict[str, Any], order: dict[str, Any]) -> dict[str, Any] | None:
    """Rebuild the local plan after a crash between exchange acceptance and plan persistence."""
    spec = intent.get("spec") if isinstance(intent.get("spec"), dict) else {}
    required = {"symbol", "direction", "order_type", "entry_price", "quantity", "stop_loss", "targets", "step", "min_qty"}
    if not required.issubset(spec) or str(order.get("status") or "") not in {"FILLED", "PARTIALLY_FILLED"}:
        return None
    order_id = int(order.get("orderId") or 0)
    if order_id <= 0:
        return None
    plan_id = hashlib.sha256(f"recover:{intent_id}".encode("utf-8")).hexdigest()[:16]
    plan = {
        "id": plan_id,
        "intent_id": intent_id,
        "symbol": spec["symbol"],
        "direction": spec["direction"],
        "order_type": spec["order_type"],
        "entry_price": spec["entry_price"],
        "quantity": spec["quantity"],
        "requested_quantity": spec["quantity"],
        "initial_risk_usdt": spec.get("initial_risk_usdt"),
        "liquidation_guard": spec.get("liquidation_guard"),
        "r_multiple": None,
        "margin_usdt": spec.get("margin_usdt"),
        "notional_usdt": spec.get("notional_usdt"),
        "leverage": spec.get("leverage"),
        "applied_leverage": intent.get("applied_leverage"),
        "margin_type": intent.get("margin_type", "isolated"),
        "stop_loss": spec["stop_loss"],
        **({"no_stop": True, "opened_without_stop": True} if spec.get("no_stop") else {}),
        **({"no_targets": True} if spec.get("no_targets") else {}),
        "targets": list(spec["targets"]),
        "step": spec["step"],
        "min_qty": spec["min_qty"],
        "min_notional": spec.get("min_notional"),
        "entry_order_id": order_id,
        "entry_order_status": order["status"],
        "entry_client_order_id": intent.get("client_order_id"),
        "status": "KURTARILDI · KORUMA KONTROLÜ",
        "created_at": intent.get("created_at") or now_iso(),
        "source": intent.get("source", "V25_RECOVERY"),
        "live": True,
        "recovered_after_restart": True,
        "protection_ids": [],
        "protection_cleanup_state": "IDLE",
        "protection_cleanup_pending_ids": [],
        "protection_cleanup_last_error": None,
        "protection_cleanup_attempted_at": None,
        "exchange_order_ids": [order_id],
    }
    from . import original_v2_live
    if plan.get("source") == "MANUAL":
        for key in ("tp1_fraction", "tp2_fraction", "good_till_ms", "limit_expiry_minutes"):
            if spec.get(key) is not None:
                plan[key] = spec[key]
    if original_v2_live.plan_is_original(plan):
        for key in ("initial_stop_loss", "initial_quantity", "original_risk_budget", "original_cost_bps", "risk_adjustment"):
            plan[key] = spec.get(key)
        if spec.get("tp1_fraction") is not None:
            plan["tp1_fraction"] = spec["tp1_fraction"]
        plan["original_tp_attempted"] = True
    return plan


async def recover_orphan_plans(client: BinanceLiveClient, state: dict[str, Any], positions: dict[str, dict[str, Any]]) -> int:
    recovered_count = 0
    active_symbols = {
        (str(plan.get("symbol") or ""), hedge_side(plan)) for plan in state.get("plans", {}).values()
        if plan.get("status") not in {"KAPANDI", "İPTAL"}
    }
    intents = sorted(
        state.get("intents", {}).items(),
        key=lambda item: str(item[1].get("created_at") or ""),
        reverse=True,
    )
    for intent_id, intent in intents:
        symbol = str(intent.get("symbol") or "")
        client_id = str(intent.get("client_order_id") or "")
        side = hedge_side(intent.get("spec") if isinstance(intent.get("spec"), dict) else None)
        if not symbol or (symbol, side) in active_symbols or not client_id.startswith(LIVE_CLIENT_PREFIX):
            continue
        if side:
            if await live_plan_position(client.side_view(side), symbol) is None:
                continue
        elif symbol not in positions:
            continue
        order = await find_order(client, symbol, client_id)
        if not order:
            continue
        recovery_spec = intent.get("spec") if isinstance(intent.get("spec"), dict) else {}
        recovery_spec = {
            **recovery_spec,
            "symbol": symbol,
            "side": "BUY" if str(recovery_spec.get("direction") or "").upper() == "LONG" else "SELL",
        }
        if not order_matches_spec(order, recovery_spec, client_id):
            add_event(state, "LIVE_FOREIGN_ORDER", "İlişkisiz canlı emir uzlaştırılmadı; sahiplenilmedi.", symbol=symbol, client_order_id_suffix=client_id[-8:])
            continue
        plan = recover_plan_from_intent(intent_id, intent, order)
        if plan is None:
            continue
        if side:
            plan["position_side"] = side
        state["plans"] = {plan["id"]: plan, **state.get("plans", {})}
        active_symbols.add((symbol, side))
        add_event(
            state,
            "LIVE_PLAN_RECOVERED",
            f"{symbol} canlı pozisyonu kalıcı niyet kaydından kurtarıldı; Stop/TP denetimi başlatıldı.",
            symbol=symbol,
            plan_id=plan["id"],
        )
        recovered_count += 1
    return recovered_count


async def cleanup_orphan_protection_orders(
    client: BinanceLiveClient,
    state: dict[str, Any],
    positions: dict[str, dict[str, Any]],
    open_algos: list[dict[str, Any]],
) -> int:
    """Cancel V25-owned Stop/TP algos left on the exchange with no matching
    position and no tracked plan (e.g. after a plan record was lost on restart)."""
    active_plan_symbols = {
        (str(plan.get("symbol") or "").upper(), hedge_side(plan)) for plan in state.get("plans", {}).values()
        if plan.get("status") not in {"KAPANDI", "İPTAL"}
    }
    cancelled = 0
    for row in open_algos:
        if not isinstance(row, dict):
            continue
        symbol = str(row.get("symbol") or "").upper()
        client_algo_id = str(row.get("client_algo_id") or "")
        algo_id = row.get("algo_id")
        if not symbol or not algo_id or not client_algo_id.startswith(LIVE_CLIENT_PREFIX):
            continue
        side = hedge_side(row)
        if side:
            if (symbol, side) in active_plan_symbols or await live_plan_position(client.side_view(side), symbol) is not None:
                continue
        elif symbol in positions or any(active == symbol for active, _side in active_plan_symbols):
            continue
        try:
            await client.signed("DELETE", "/fapi/v1/algoOrder", {"symbol": symbol, "algoId": algo_id})
        except LiveExchangeError:
            continue
        cancelled += 1
        add_event(
            state,
            "ORPHAN_PROTECTION_CLEANUP",
            f"{symbol} için pozisyonu ve plan kaydı olmayan sahipsiz V25 koruma emri iptal edildi.",
            symbol=symbol,
            algo_id=int(algo_id),
        )
    return cancelled


def demo_certificate(application: Any) -> dict[str, Any]:
    state = getattr(application.state, "v21_demo", None)
    if not state:
        return {}
    certificate = certificate_payload(state)
    required = env_flag("PROTREBOT_LIVE_REQUIRE_DEMO_CERTIFICATE", default=False)
    certified = certificate.get("status") == "DEMO SERTİFİKALI"
    return {
        **certificate,
        "live_allowed": not required or certified,
        "live_allowance_status": "DEMO CERTIFICATION REQUIRED" if required else "LIVE ALLOWED — DEMO CERTIFICATION WAIVED",
    }


def readiness(
    application: Any,
    state: dict[str, Any],
    request: Request | None = None,
    credentials: tuple[str, str] | None = None,
) -> dict[str, Any]:
    consent = consent_status(state, request, credentials)
    snapshot = state.get("snapshot") or {}
    gates = release_gates(
        credentials=bool(consent.get("fingerprint")), consent_active=bool(consent.get("active")),
        connected=bool(state.get("connected")) and not account_rate_limit_active(state), one_way=not bool(snapshot.get("hedge_mode", True)) or bool(state.get("manual_hedge")),  # botlar ayrıca Hedge'i reddeder
        policy_acknowledged=state.get("policy_ack_digest") == policy_digest(state["policy"]),
        demo_certificate=demo_certificate(application),
    )
    return {"ready": release_ready(gates), "score": round(sum(1 for item in gates if item["passed"]) / len(gates) * 100), "gates": gates, "demo_certificate": demo_certificate(application)}


def readiness_for(
    application: Any,
    state: dict[str, Any],
    request: Request | None = None,
    credentials: tuple[str, str] | None = None,
) -> dict[str, Any]:
    if "credentials" in inspect.signature(readiness).parameters:
        return readiness(application, state, request, credentials)
    return readiness(application, state, request)


def live_plan_is_active(plan: dict[str, Any]) -> bool:
    return str(plan.get("status") or "").upper() not in {"KAPANDI", "İPTAL", "CLOSED", "CANCELLED"}


def visible_live_plans(state: dict[str, Any], limit: int = 50) -> list[dict[str, Any]]:
    """Ekrana giden planlar: en yeni kayıtlar ve daha eski olsa da pozisyonu açık olanlar."""
    plans = list(state.get("plans", {}).values())
    return plans[:limit] + [plan for plan in plans[limit:] if plan.get("position_status") == "OPEN" and live_plan_is_active(plan)]


def live_plan_can_mutate(plan: dict[str, Any]) -> bool:
    if plan.get("mutation_policy") == "READ_ONLY_EXTERNAL":
        return False
    return plan.get("provenance_state") == "CONFIRMED"


def confirm_live_plan_provenance(plan: dict[str, Any], position: dict[str, Any]) -> bool:
    if plan.get("provenance_state") in {"BROKEN", "NO_PROVENANCE"} or plan.get("mutation_policy") == "READ_ONLY_EXTERNAL":
        return False
    if str(position.get("symbol") or "").upper() != str(plan.get("symbol") or "").upper():
        return False
    if str(position.get("direction") or "").upper() != str(plan.get("direction") or "").upper():
        return False
    try:
        quantity = Decimal(str(position.get("quantity")))
        expected = Decimal(str(plan.get("requested_quantity", plan.get("quantity"))))
    except (TypeError, ValueError, ArithmeticError):
        return False
    if not quantity.is_finite() or not expected.is_finite() or quantity <= 0 or expected <= 0 or quantity > expected:
        return False
    if not plan.get("entry_order_id") or not plan.get("entry_client_order_id"):
        return False
    plan.setdefault("requested_quantity", decimal_text(expected))
    plan["quantity"] = decimal_text(quantity)
    plan["provenance_state"] = "CONFIRMED"
    if plan.get("source") == "V25_AUTO":
        observation.emit("fills", intent_id=str(plan.get("intent_id") or ""),
                         expected_entry=plan.get("entry_price"), initial_risk_usdt=plan.get("initial_risk_usdt"),
                         entries=[{"qty": plan["quantity"], "price": position.get("entry_price")}],
                         fill_source="VERIFIED_POSITION")
    return True


def provenance_failure_details(plan: dict[str, Any], position: dict[str, Any] | None) -> list[str]:
    if position is None:
        return ["position_missing"]
    failures: list[str] = []
    if str(position.get("symbol") or "").upper() != str(plan.get("symbol") or "").upper():
        failures.append("symbol_mismatch")
    if str(position.get("direction") or "").upper() != str(plan.get("direction") or "").upper():
        failures.append("direction_mismatch")
    try:
        quantity = Decimal(str(position.get("quantity")))
        expected = Decimal(str(plan.get("requested_quantity", plan.get("quantity"))))
        if not quantity.is_finite() or not expected.is_finite() or quantity <= 0 or expected <= 0 or quantity > expected:
            failures.append("quantity_mismatch")
    except (TypeError, ValueError, ArithmeticError):
        failures.append("quantity_unreadable")
    if not plan.get("entry_order_id") or not plan.get("entry_client_order_id"):
        failures.append("entry_identity_missing")
    return failures or ["plan_not_confirmed"]


def protection_trigger_price(order: dict[str, Any]) -> Decimal:
    value = order.get("trigger_price")
    if value is None:
        value = order.get("triggerPrice")
    if value is None:
        value = order.get("stop_price")
    if value is None:
        value = order.get("stopPrice")
    try:
        parsed = Decimal(str(value))
        return parsed if parsed.is_finite() else Decimal("0")
    except (TypeError, ValueError, ArithmeticError):
        return Decimal("0")


def find_candidate_protection_orders(
    symbol: str,
    position_side: str,
    position_qty: Decimal | str | float,
    open_algo_orders: list[dict[str, Any]],
    step_size: Decimal | str | float,
) -> dict[str, list[dict[str, Any]]]:
    """Classify PTBLV protection orders without exchange or state access."""
    expected_side = {
        "LONG": "SELL",
        "SHORT": "BUY",
    }.get(str(position_side).upper())

    try:
        expected_quantity = Decimal(str(position_qty))
        quantity_step = Decimal(str(step_size))
    except (TypeError, ValueError, ArithmeticError):
        return {
            "stop_loss_candidates": [],
            "target_candidates": [],
            "matched": [],
            "unmatched": [{
                "reason": "INVALID_POSITION_QUANTITY_OR_STEP_SIZE",
                "orders": list(open_algo_orders or []),
            }],
        }

    if (
        not expected_side
        or not expected_quantity.is_finite()
        or expected_quantity <= 0
        or not quantity_step.is_finite()
        or quantity_step <= 0
    ):
        return {
            "stop_loss_candidates": [],
            "target_candidates": [],
            "matched": [],
            "unmatched": [{
                "reason": "INVALID_POSITION_SIDE_QUANTITY_OR_STEP_SIZE",
                "orders": list(open_algo_orders or []),
            }],
        }

    normalized_symbol = str(symbol or "").upper()
    stop_loss_candidates: list[dict[str, Any]] = []
    target_candidates: list[dict[str, Any]] = []
    matched: list[dict[str, Any]] = []
    unmatched: list[dict[str, Any]] = []

    for order in open_algo_orders or []:
        if not isinstance(order, dict):
            continue

        client_algo_id = str(
            order.get("client_algo_id")
            or order.get("clientAlgoId")
            or order.get("client_order_id")
            or order.get("clientOrderId")
            or ""
        )

        # Non-V25 orders are outside external adoption scope.
        if not client_algo_id.startswith(LIVE_CLIENT_PREFIX):
            continue

        raw_algo_id = order.get("algo_id")
        if raw_algo_id is None:
            raw_algo_id = order.get("algoId")
        try:
            algo_id = int(raw_algo_id)
            if algo_id <= 0:
                raise ValueError
        except (TypeError, ValueError, ArithmeticError):
            algo_id = None

        order_symbol = str(order.get("symbol") or "").upper()
        order_side = str(order.get("side") or "").upper()
        order_position_side = str(
            order.get("position_side")
            or order.get("positionSide")
            or "BOTH"
        ).upper()
        order_type = str(order.get("type") or "").upper()
        raw_close_position = order.get("close_position")
        if raw_close_position is None:
            raw_close_position = order.get("closePosition", False)
        close_position = (
            raw_close_position is True
            or str(raw_close_position).lower() == "true"
        )
        raw_quantity = order.get("quantity")
        if raw_quantity is None:
            raw_quantity = order.get("origQty")
        if raw_quantity is None:
            raw_quantity = order.get("qty")

        try:
            order_quantity = Decimal(str(raw_quantity))
        except (TypeError, ValueError, ArithmeticError):
            order_quantity = None

        failures: list[str] = []
        if algo_id is None:
            failures.append("MISSING_ALGO_ID")
        if order_symbol != normalized_symbol:
            failures.append("SYMBOL_MISMATCH")
        if order_side != expected_side:
            failures.append("SIDE_MISMATCH")
        if order_position_side != "BOTH":
            failures.append("POSITION_SIDE_MISMATCH")

        is_stop = order_type in {"STOP_MARKET", "STOP"}
        is_target = order_type in {"TAKE_PROFIT_MARKET", "TAKE_PROFIT"}
        if not is_stop and not is_target:
            failures.append("UNSUPPORTED_PROTECTION_TYPE")
        elif is_stop and not close_position:
            failures.append("UNSUPPORTED_PARTIAL_STOP")
        elif is_target and not close_position and (
            order_quantity is None
            or not order_quantity.is_finite()
            or order_quantity <= 0
            or order_quantity - expected_quantity > quantity_step
        ):
            failures.append("QUANTITY_MISMATCH")

        if failures:
            unmatched.append({
                "order": order,
                "client_algo_id": client_algo_id,
                "reasons": failures,
            })
            continue

        normalized_order = {
            **order,
            "close_position": close_position,
        }
        matched.append(normalized_order)
        if is_stop:
            stop_loss_candidates.append(normalized_order)
        else:
            target_candidates.append(normalized_order)

    target_candidates.sort(
        key=protection_trigger_price,
        reverse=str(position_side).upper() == "SHORT",
    )

    return {
        "stop_loss_candidates": stop_loss_candidates,
        "target_candidates": target_candidates,
        "matched": matched,
        "unmatched": unmatched,
    }


def owned_protection_rows(plan: dict[str, Any], rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    expected = {
        str(value) for value in (
            plan.get("stop_client_id"),
            client_id_for("TP1", str(plan.get("intent_id") or "")),
            client_id_for("TP2", str(plan.get("intent_id") or "")),
            client_id_for("TP12", str(plan.get("intent_id") or "")),
            client_id_for("TP3", str(plan.get("intent_id") or "")),
            *smart_guard_client_ids(plan),
        ) if value
    }
    return [
        row for row in rows
        if isinstance(row, dict)
        and str(row.get("symbol") or "").upper() == str(plan.get("symbol") or "").upper()
        and str(row.get("client_algo_id") or "") in expected
    ]


def plan_is_user_no_stop(plan: dict[str, Any]) -> bool:
    """Kullanıcının bilerek stopsuz açtığı ve henüz stop eklemediği plan."""
    return bool(plan.get("no_stop")) and not plan.get("stop_loss") and not plan.get("stop_algo_id")


def protection_reason_ok(plan: dict[str, Any]) -> bool:
    reason = plan.get("protection_match_reason")
    return reason == "EXACT_IDENTITY" or (reason == "USER_NO_STOP" and plan_is_user_no_stop(plan))


def classify_plan_protection(
    plan: dict[str, Any],
    rows: list[dict[str, Any]],
) -> tuple[str, list[dict[str, Any]], str]:
    """Classify the required Stop without claiming an unrelated order."""
    if plan_is_user_no_stop(plan):
        return "MATCHED", [], "USER_NO_STOP"  # kullanıcı bilerek stopsuz açtı: eksik stop onarılmaz, pozisyon kapatılmaz
    symbol = str(plan.get("symbol") or "").upper()
    direction = str(plan.get("direction") or "").upper()
    expected_side = "SELL" if direction == "LONG" else "BUY" if direction == "SHORT" else ""
    stop_client_id = str(plan.get("stop_client_id") or "")
    expected_algo_id = str(plan.get("stop_algo_id") or "")
    active_statuses = {"NEW", "WORKING", "PENDING_NEW", "PARTIALLY_FILLED"}
    same_shape: list[dict[str, Any]] = []
    exact: list[dict[str, Any]] = []
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        row_symbol = str(row.get("symbol") or "").upper()
        row_side = str(row.get("side") or "").upper()
        row_type = str(row.get("type") or "").upper()
        row_status = str(row.get("status") or "").upper()
        if (
            (stop_client_id and str(row.get("client_algo_id") or "") == stop_client_id)
            or (expected_algo_id and str(row.get("algo_id") or "") == expected_algo_id)
        ):
            exact.append(row)
        if str(row.get("client_algo_id") or "") in smart_guard_client_ids(plan):
            continue  # Akıllı Kâr Koruma geçici stopu orijinal Stop sayılmaz ve onu belirsizleştirmez
        if ticket_protection.is_ticket_order(row):
            continue  # işleme özel Stop da ana Stop değildir
        if row_symbol == symbol and row_side == expected_side and row_type == "STOP_MARKET" and row_status in active_statuses:
            same_shape.append(row)
    if len(exact) == 1:
        row = exact[0]
        planned_trigger = protection_trigger_price({"trigger_price": plan.get("stop_loss")})
        parameters_match = (
            str(row.get("symbol") or "").upper() == symbol
            and str(row.get("side") or "").upper() == expected_side
            and str(row.get("type") or "").upper() == "STOP_MARKET"
            and str(row.get("status") or "").upper() in active_statuses
            and planned_trigger > 0 and protection_trigger_price(row) == planned_trigger
            and _truthy(row.get("close_position", row.get("closePosition")))
            and str(row.get("working_type") or row.get("workingType") or "").upper() == "MARK_PRICE"
        )
        if not parameters_match:
            return "UNKNOWN", exact, "EXACT_PARAMETERS_MISMATCH"
        return "MATCHED", exact, "EXACT_IDENTITY"
    if len(exact) > 1:
        return "UNKNOWN", exact, "DUPLICATE_EXACT_IDENTITY"
    if len(same_shape) == 1:
        return "UNKNOWN", same_shape, "FALLBACK_SYMBOL_DIRECTION_TYPE"
    if len(same_shape) > 1:
        return "UNKNOWN", same_shape, "AMBIGUOUS_SYMBOL_DIRECTION_TYPE"
    return "MISSING", [], "REQUIRED_STOP_NOT_FOUND"


def exchange_protection_view(plan: dict[str, Any], snapshot: dict[str, Any]) -> dict[str, bool]:
    result = {"stop": False, "tp1": False, "tp3": False}
    if snapshot.get("open_algo_orders_available") is not True or not live_plan_can_mutate(plan):
        return result
    direction = str(plan.get("direction") or "").upper()
    if direction not in {"LONG", "SHORT"} or not plan.get("symbol"):
        logger.warning("LIVE_PROTECTION_DISPLAY_UNVERIFIED target=plan")
        return result
    rows = snapshot.get("open_algo_orders", [])
    result["stop"] = classify_plan_protection(plan, rows)[0] == "MATCHED" and not plan_is_user_no_stop(plan)
    targets = plan.get("targets")
    if not isinstance(targets, list) or len(targets) < 3 or not plan.get("intent_id"):
        return result
    common = {
        "symbol": plan["symbol"], "side": "SELL" if direction == "LONG" else "BUY",
        "type": "TAKE_PROFIT_MARKET", "workingType": TARGET_WORKING_TYPE,
    }
    for label, params in (
        ("tp1", {"triggerPrice": targets[0], "reduceOnly": "true", "clientAlgoId": client_id_for("TP12", plan["intent_id"])}),
        ("tp3", {"triggerPrice": targets[2], "closePosition": "true", "clientAlgoId": client_id_for("TP3", plan["intent_id"])}),
    ):
        try:
            if label == "tp1":
                # Kısmi kapatma sonrası TP1 miktarı küçültüldüyse kaydedilen yeni miktar beklenir.
                params["quantity"] = str(plan["tp12_quantity"]) if plan.get("tp12_quantity") else decimal_text(floor_step(
                    Decimal(str(plan.get("initial_quantity") or plan.get("quantity"))) * plan_tp1_fraction(plan),
                    Decimal(str(plan["step"])),
                ))
            result[label] = existing_entry_protection_algo({**common, **params}, rows) is not None
        except (LiveExchangeError, KeyError, TypeError, ValueError, ArithmeticError):
            logger.warning("LIVE_PROTECTION_DISPLAY_UNVERIFIED target=%s", label)
    if plan.get("source") == "MANUAL" and plan.get("tp2_client_id"):
        # Yalnız gösterim: manuel TP2 emri borsada açık mı (kimlik + yön + tür + fiyat).
        result["tp2"] = any(
            isinstance(row, dict)
            and str(row.get("client_algo_id") or "") == str(plan["tp2_client_id"])
            and str(row.get("side") or "").upper() == common["side"]
            and str(row.get("type") or "").upper() == "TAKE_PROFIT_MARKET"
            and str(row.get("status") or "").upper() in {"NEW", "WORKING", "PENDING_NEW"}
            for row in rows if isinstance(rows, list)
        )
    return result


PROTECTION_UNCERTAIN_REASONS = {
    "EXACT_PARAMETERS_MISMATCH": "borsadaki stop kayıtla aynı kimlikte ama fiyatı/türü/ayarı uyuşmuyor",
    "DUPLICATE_EXACT_IDENTITY": "aynı kimlikle borsada birden fazla stop var",
    "FALLBACK_SYMBOL_DIRECTION_TYPE": "borsada bu coinde tek bir stop var ama kimliği bu plana ait olduğunu göstermiyor",
    "AMBIGUOUS_SYMBOL_DIRECTION_TYPE": "borsada bu coinde birden fazla stop var, hangisinin bu plana ait olduğu belli değil",
    "ENTRY_TP_IDENTITY_UNKNOWN": "giriş sonrası kâr hedefi emrinin kimliği doğrulanamadı",
}


def record_protection_ownership_uncertain(
    state: dict[str, Any],
    plan: dict[str, Any],
    reason: str,
) -> None:
    state["reconciliation_required"] = True
    lock_live_execution(state, "PROTECTION_PARAMETERS_UNKNOWN", unknown=True, symbol=str(plan.get("symbol") or ""))
    plan_id = str(plan.get("id") or "")
    if any(
        isinstance(event, dict)
        and event.get("kind") == "OWNERSHIP_UNCERTAIN"
        and event.get("plan_id") == plan_id
        and event.get("reason") == reason
        for event in state.get("events", [])
    ):
        return
    add_event(
        state,
        "OWNERSHIP_UNCERTAIN",
        f"{plan.get('symbol')} Stop sahipliği doğrulanamadı; otomatik koruma değişikliği yapılmadı. Sebep: {PROTECTION_UNCERTAIN_REASONS.get(reason, reason)}.",
        symbol=plan.get("symbol"),
        plan_id=plan_id,
        reason=reason,
        protection_status="UNKNOWN",
    )


def reconcile_monitoring_targets(state: dict[str, Any], plan: dict[str, Any], rows: list[dict[str, Any]]) -> None:
    targets = [str(value) for value in plan.get("monitoring_targets", []) if str(value)]
    if not targets:
        return
    exchange_backed = True
    for target in targets:
        try:
            prices = plan.get("targets")
            if target not in {"TP1", "TP2", "TP3"} or not isinstance(prices, list) or len(prices) != 3:
                raise ValueError("Target prices are unavailable")
            combined = target in {"TP1", "TP2"}
            params = {
                "symbol": plan["symbol"], "side": "SELL" if plan["direction"] == "LONG" else "BUY",
                "type": "TAKE_PROFIT_MARKET", "workingType": TARGET_WORKING_TYPE,
                "triggerPrice": prices[0] if combined else prices[2],
                "clientAlgoId": client_id_for("TP12" if combined else "TP3", str(plan.get("intent_id") or "")),
            }
            if combined:
                params["quantity"] = decimal_text(floor_step(Decimal(str(plan["quantity"])) * plan_tp1_fraction(plan), Decimal(str(plan["step"]))))
                params["reduceOnly"] = "true"
            else:
                params["closePosition"] = "true"
            if existing_entry_protection_algo(params, rows) is None:
                exchange_backed = False
        except (KeyError, ValueError, ArithmeticError, LiveExchangeError) as exc:
            logger.warning("TP_MONITORING_PARAMETERS_UNKNOWN symbol=%s target=%s reason=%s", plan.get("symbol"), target, exc)
            exchange_backed = False
    previous = plan.get("monitoring_targets_exchange_backed")
    plan["monitoring_targets_exchange_backed"] = exchange_backed
    plan["tp_protection_state"] = "EXCHANGE_BACKED" if exchange_backed else "UNPROTECTED"
    if not exchange_backed:
        plan["status"] = (
            "STOPSUZ · TP KORUMASIZ (İZLEME)" if plan_is_user_no_stop(plan)
            else "STOP AKTİF · TP KORUMASIZ (İZLEME)" if plan.get("stop_algo_id") else "TP KORUMASIZ · STOP DOĞRULANIYOR"
        )
    elif plan_is_user_no_stop(plan):
        plan["status"] = "STOPSUZ · TP AKTİF"
    elif plan.get("stop_algo_id"):
        plan["status"] = "KORUMA AKTİF"
    plan["monitoring_targets_reconciled_at"] = now_iso()
    logger.warning(
        "TP_MONITORING_RECONCILED symbol=%s targets=%s exchange_backed=%s",
        plan.get("symbol"), ",".join(targets), exchange_backed,
    )
    if previous != exchange_backed or not any(
        event.get("kind") == "TP_MONITORING_RECONCILED" and event.get("plan_id") == plan.get("id")
        for event in state.get("events", []) if isinstance(event, dict)
    ):
        add_event(
            state,
            "TP_MONITORING_RECONCILED",
            f"{plan.get('symbol')} monitoring targets reconciliation tamamlandı; exchange_backed={exchange_backed}.",
            symbol=plan.get("symbol"),
            plan_id=plan.get("id"),
            monitoring_targets=targets,
            exchange_backed=exchange_backed,
        )


def record_live_entry_check(
    checks: list[dict[str, Any]] | None,
    check: str,
    passed: bool,
    detail: str,
    *,
    symbol: str | None = None,
) -> None:
    result = {
        "check": check[:64],
        "passed": bool(passed),
        "detail": sanitized_exception_message(str(detail))[:180],
    }
    if checks is None:
        return
    checks.append(result)
    logger.info(
        "LIVE_ENTRY_CHECK symbol=%s check=%s result=%s detail=%s",
        normalize_symbol(symbol) if symbol else "—",
        result["check"],
        "PASS" if result["passed"] else "FAIL",
        result["detail"],
    )


def credential_resolution_detail(codes: list[str]) -> str:
    details = {
        "owner_inactive": "OWNER hesap yetkisi aktif değil.",
        "vault_unavailable": "OWNER key kasasına ulaşılamadı.",
        "vault_row_missing": "OWNER key kasasında etkin LIVE anahtarı bulunamadı.",
        "vault_inactive": "OWNER kasasındaki LIVE bağlantısı devre dışı.",
        "vault_fingerprint_mismatch": "Kasa kimliği, yetkili LIVE hesap kimliğiyle eşleşmedi.",
        "vault_permissions_unverified": "Binance API izinleri güvenli kullanım için doğrulanamadı.",
        "vault_decrypt_failed": "Şifreli OWNER key kasası çözülemedi.",
        "decrypted_fingerprint_mismatch": "Kasadan çözülen anahtar kayıtlı kimlikle eşleşmedi.",
        "invalid_identity": "OWNER yetki kimliği eksik veya geçersiz.",
        "invalid_scope": "OWNER key kasa kapsamı bulunamadı.",
    }
    for code in reversed(codes):
        if code in details:
            return details[code]
    return "OWNER hesabındaki güncel LIVE anahtarı çözümlenemedi."


async def background_authorization_active(application: Any, state: dict[str, Any] | None) -> bool:
    from .exchange_connections import authoritative_user_version_active, clear_session_vault_for_user_cache

    if not isinstance(state, dict):
        return False
    authorization = state.get("auto_authorization") or {}
    if not authorization.get("user_id") or float(authorization.get("expires_at_epoch") or 0) <= time.time():
        authorization = state.get("live_session_authorization") or {}
    valid = await authoritative_user_version_active(
        application, str(authorization.get("user_id") or ""), authorization.get("auth_version"),
    )
    if not valid:
        clear_session_vault_for_user_cache(application, str(authorization.get("user_id") or ""))
        if not session_lock_already_applied(state):
            lock_live_execution(state, "SESSION_REVOKED_OR_AUTHORITY_UNAVAILABLE")
    return valid


def session_lock_already_applied(state: dict[str, Any]) -> bool:
    """Oturum kilidi zaten tam uygulanmışsa True: döngü her 5 sn'de yeni olay/bildirim üretmesin.
    Kilidin herhangi bir parçası açılmışsa (ARM, otomasyon, Original oturumu) False döner ve kilit yeniden uygulanır."""
    from . import original_v2_live
    lock_reason = state.get("live_lock_reason") if isinstance(state.get("live_lock_reason"), dict) else {}
    return bool(
        lock_reason.get("code") == "SESSION_REVOKED_OR_AUTHORITY_UNAVAILABLE"
        and state.get("real_trading_locked") is True
        and float(state.get("armed_until") or 0) == 0.0
        and state.get("live_auto_trade") is not True
        and not (state.get("auto") or {}).get("enabled")
        and not original_v2_live.running(state)
    )


_BACKGROUND_AUTH_RECENT: dict[int, float] = {}
BACKGROUND_AUTH_RECENT_SECONDS = 15.0


async def background_authorization_recent(application: Any, state: dict[str, Any] | None) -> bool:
    """Okuma/koruma istekleri için olumlu oturum doğrulamasını 15 sn yeniden kullanır.

    Bir hesap taraması ~9 imzalı istek yapar; her biri için uzak veritabanına gitmek taramayı
    saniyelere uzatıyor, geçici gecikmede tüm kontrolü düşürüyordu. Yalnız olumlu sonuç
    tutulur; olumsuz sonuç önbelleğe alınmaz. Yeni giriş emri (POST /order) bu önbelleği
    kullanmaz, her seferinde tam doğrulama yapar.
    """
    key = id(state)
    now = time.monotonic()
    checked = _BACKGROUND_AUTH_RECENT.get(key)
    if checked is not None and 0 <= now - checked < BACKGROUND_AUTH_RECENT_SECONDS:
        return True
    valid = await background_authorization_active(application, state)
    if valid:
        _BACKGROUND_AUTH_RECENT[key] = now
    else:
        _BACKGROUND_AUTH_RECENT.pop(key, None)
    return valid


async def auto_session_credentials(
    application: Any,
    state: dict[str, Any],
    *,
    force_refresh: bool = False,
    check_results: list[dict[str, Any]] | None = None,
) -> tuple[str, str]:
    state["credential_resolution_retryable"] = False
    if not any((state.get(key) or {}).get("user_id") for key in ("auto_authorization", "live_session_authorization")):
        state["credential_resolution_reason"] = "monitoring_authorization_pending"
        return "", ""
    authorized = await background_authorization_active(application, state)
    record_live_entry_check(
        check_results,
        "owner_session_authority",
        authorized,
        "OWNER oturum yetkisi güncel." if authorized else "OWNER oturum yetkisi, kullanıcı hesabı yetki sürümünde doğrulanamadı.",
    )
    if not authorized:
        state["credential_resolution_reason"] = "OWNER oturum yetkisi güncel olarak doğrulanamadı."
        return "", ""
    authorizations = [state.get("auto_authorization") or {}, state.get("live_session_authorization") or {}]
    attempted: set[tuple[str, str, str]] = set()
    diagnostics: list[str] = []
    for index, authorization in enumerate(authorizations):
        if index == 0 and float(authorization.get("expires_at_epoch") or 0) <= time.time():
            continue
        identity = tuple(str(authorization.get(key) or "").strip() for key in ("session_id", "user_id", "fingerprint"))
        if not all(identity) or identity in attempted:
            continue
        attempted.add(identity)
        credentials = await session_credentials_for_identity(
            application,
            identity[0],
            identity[1],
            "LIVE",
            identity[2],
            force_refresh=force_refresh,
            auth_version=authorization.get("auth_version"),
            auth_expires_at_epoch=authorization.get("auth_expires_at_epoch"),
            diagnostic_codes=diagnostics,
        )
        # Monitoring must continue for an existing protected position after
        # entry consent expires. Entry paths independently require active
        # consent through readiness_for/fresh_auto_submission_credentials.
        if usable_live_credentials(credentials):
            state["credential_resolution_reason"] = None
            record_live_entry_check(
                check_results,
                "live_key_vault",
                True,
                "OWNER kasasındaki LIVE anahtarı güncel kimlikle çözümlendi.",
            )
            return credentials
    record_live_entry_check(
        check_results,
        "live_key_vault",
        False,
        credential_resolution_detail(diagnostics),
    )
    state["credential_resolution_reason"] = credential_resolution_detail(diagnostics)
    return "", ""


async def fresh_auto_submission_credentials(
    application: Any,
    state: dict[str, Any],
    *,
    check_results: list[dict[str, Any]] | None = None,
) -> tuple[str, str]:
    from .free_trial import require_background_entry
    try:
        await require_background_entry(application, str((state.get("auto_authorization") or {}).get("user_id") or ""), live=True)
    except HTTPException as exc:
        detail = sanitized_exception_message(str(exc.detail))
        record_live_entry_check(check_results, "owner_entry_authorization", False, detail)
        raise LiveExchangeError(
            detail,
            http_status=exc.status_code,
            check_key="owner_entry_authorization",
        ) from exc
    record_live_entry_check(check_results, "owner_entry_authorization", True, "OWNER hesabının canlı giriş yetkisi geçerli.")
    credentials = await auto_session_credentials(
        application,
        state,
        force_refresh=True,
        check_results=check_results,
    )
    if not usable_live_credentials(credentials):
        record_live_entry_check(check_results, "api_key_validation", False, "Güncel LIVE API anahtarı doğrulanamadı.")
        return "", ""
    record_live_entry_check(check_results, "api_key_validation", True, "Güncel LIVE API anahtar biçimi doğrulandı.")
    auto_authorization = state.get("auto_authorization") if isinstance(state.get("auto_authorization"), dict) else {}
    authorization_active = float(auto_authorization.get("expires_at_epoch") or 0) > time.time()
    record_live_entry_check(
        check_results,
        "auto_session_authorization",
        authorization_active,
        "Gözetimli otomasyon oturumu geçerli." if authorization_active else "Gözetimli otomasyon oturumu sona ermiş.",
    )
    if not authorization_active:
        return "", ""
    consent_active = bool(consent_status(state, credentials=credentials).get("active"))
    record_live_entry_check(
        check_results,
        "live_consent",
        consent_active,
        "24 saatlik LIVE risk onayı geçerli." if consent_active else "24 saatlik LIVE risk onayı geçersiz veya süresi dolmuş.",
    )
    if not consent_active:
        return "", ""
    execution_unlocked = state.get("real_trading_locked") is False and not live_execution_blocked(state)
    record_live_entry_check(
        check_results,
        "execution_lock",
        execution_unlocked,
        "Gerçek işlem kilidi ve acil/uzlaştırma kilitleri açık değil." if execution_unlocked else "Gerçek işlem, acil durdurma veya uzlaştırma kilidi girişe izin vermiyor.",
    )
    if not execution_unlocked:
        return "", ""
    recovery_ready = state.get("recovery_ready", False) is True
    record_live_entry_check(
        check_results,
        "recovery_readiness",
        recovery_ready,
        "LIVE recovery hazır." if recovery_ready else "LIVE recovery hazır değil.",
    )
    if not recovery_ready or not auto_session_active(state):
        if recovery_ready:
            record_live_entry_check(check_results, "auto_session_active", False, "Gözetimli otomasyon oturumu aktif değil.")
        return "", ""
    record_live_entry_check(check_results, "auto_session_active", True, "Gözetimli otomasyon oturumu aktif.")
    readiness = readiness_for(application, state, credentials=credentials)
    for gate in readiness.get("gates", []):
        if not isinstance(gate, dict):
            continue
        key = "".join(char for char in str(gate.get("key") or "readiness") if char.isalnum() or char == "_")[:48]
        record_live_entry_check(
            check_results,
            f"readiness_{key or 'gate'}",
            gate.get("passed") is True,
            str(gate.get("detail") or gate.get("label") or "Canlı yayın kapısı değerlendirilmedi."),
        )
    if not readiness.get("ready"):
        if not readiness.get("gates"):
            record_live_entry_check(check_results, "entry_readiness", False, "Canlı yayın kapılarından biri hazır değil.")
        return "", ""
    return credentials


def original_start_plan_blocker(plan: dict[str, Any]) -> str | None:
    """Original V2 başlatılırken açık plan YALNIZ sağlıksızsa engeller; sağlıklı ve korumalı plan engel değildir.

    Dolum bekleyen plan henüz pozisyon değildir; dolmuş plan için Stop korumasının borsada doğrulanmış olması şarttır."""
    symbol = str(plan.get("symbol") or "bilinmeyen")
    if plan.get("mutation_policy") == "READ_ONLY_EXTERNAL":
        return f"{symbol} dışarıdan gelen, yönetilemeyen bir plan"
    if plan.get("provenance_state") in {"BROKEN", "NO_PROVENANCE"}:
        return f"{symbol} planının borsadaki pozisyonla bağı doğrulanamadı"
    if str(plan.get("status") or "").upper() == "PNL DOĞRULANIYOR" or plan.get("pnl_verified") is False:
        return f"{symbol} kapanışının kâr/zarar doğrulaması bitmedi"
    if str(plan.get("status") or "").upper() != "DOLUM BEKLİYOR" and plan.get("protection_state") != "MATCHED":
        return f"{symbol} için Stop koruması borsada doğrulanmadı"
    if plan.get("tp_protection_state") == "UNPROTECTED":
        return f"{symbol} için hedef (TP) koruması eksik"
    return None


def live_auto_start_gate(application: Any, state: dict[str, Any], request: Request | None = None,
                         *, unlimited_daily_trades: bool = False, tolerate_healthy_plans: bool = False) -> tuple[bool, str]:
    """Require every entry authority to be valid before opening automation.

    tolerate_healthy_plans (yalnız Original V2): açık canlı plan varken de başlatmaya izin verir, ama yalnız
    plan sağlıklıysa (bkz. original_start_plan_blocker). Diğer tüm kapılar (acil durdurma, uzlaştırma, ARM,
    risk, korumasız/izlenmeyen pozisyon) aynen çalışır."""
    from . import original_v2_live
    if original_v2_live.fill_locked(state):
        return False, "Original V2 dolum güvenlik kilidi için OWNER onayı gerekli."
    if state.get("real_trading_locked") is not False:
        return False, "Gerçek işlem kilidi açık."
    if live_execution_blocked(state):
        return False, "Acil durdurma veya belirsiz uzlaştırma aktif."
    if state.get("recovery_ready") is not True or state.get("recovery_error"):
        return False, "Canlı recovery hazır değil."
    if not is_armed(state):
        return False, "Süreli canlı kilit açık değil."
    snapshot = state.get("snapshot")
    if not isinstance(snapshot, dict):
        return False, "Canlı hesap snapshot'ı mevcut değil."
    try:
        validate_live_isolated_snapshot(snapshot, state["policy"])
    except LiveExchangeError as exc:
        return False, str(exc)
    active_plans = [plan for plan in state.get("plans", {}).values() if isinstance(plan, dict) and live_plan_is_active(plan)]
    if active_plans:
        if not tolerate_healthy_plans:
            return False, "Aktif LIVE plan varken otomasyon açılamaz."
        for plan in active_plans:
            blocker = original_start_plan_blocker(plan)
            if blocker:
                return False, f"Açık işlem varken bot başlatılamaz: {blocker}."
    tracked_symbols = {str(plan.get("symbol") or "").upper() for plan in active_plans}
    unmanaged_positions = [
        position for position in snapshot.get("positions", [])
        if str(position.get("symbol") or "").upper() not in tracked_symbols
    ]
    if unmanaged_positions and live_bot_runners(application):
        # Grid / DCA / KAIS FARMER kendi pozisyonlarını ve borsa tarafı korumalarını kendileri yönetir; "yönetilmeyen" sayılmaz.
        # Okunamazsa güvenli taraf: eskisi gibi engeller.
        try:
            owned = {normalize_symbol(str(item)) for item in combined_reserved_risk(application, live_reservation_owner(state, request), owner=True).get("symbols") or []}
        except Exception:  # noqa: BLE001
            owned = set()
            logger.warning("BOT_OWNED_SYMBOLS_READ_FAILED")
        unmanaged_positions = [p for p in unmanaged_positions if normalize_symbol(str(p.get("symbol") or "")) not in owned]
    if unmanaged_positions:
        symbols = ", ".join(str(position.get("symbol") or "UNKNOWN") for position in unmanaged_positions[:3])
        return False, f"V25 dışı açık pozisyon protection kapsamı dışında: {symbols}. Önce manuel pozisyonu yönetin."
    release = readiness(application, state, request)
    if not release["ready"]:
        return False, "Canlı yayın kapıları tamamlanmadı."
    # Manuel için açılan Hedge, hesap boşsa başlatırken kendiliğinden kapanır; Başlat düğmesi bu yüzden kilitlenmez.
    releasable = bool(state.get("manual_hedge")) and not snapshot.get("positions") and not any(
        isinstance(plan, dict) and live_plan_is_active(plan) for plan in state.get("plans", {}).values())
    if snapshot.get("hedge_mode") is not False and not releasable:
        return False, ("Önce açık manuel işlemleri ve bekleyen emirleri kapat." if state.get("manual_hedge") else "Canlı hesap One-way modunda değil.")
    available_balance = snapshot.get("available_balance")
    if available_balance is None or not math.isfinite(float(available_balance)) or float(available_balance) <= 0:
        return False, "Canlı hesap bakiyesi hazır değil."
    daily = live_daily_metrics(state)
    if int(daily.get("unverified_closures", 0)) != 0:
        return False, "Doğrulanmamış kapanış recovery gerektiriyor."
    allowed_symbols = live_auto_symbol_scope(state)
    if not allowed_symbols:
        return False, "Kayıtlı izinli parite listesi boş; otomasyon başlayamaz."
    direction = "LONG" if state["policy"].get("allow_long") else "SHORT" if state["policy"].get("allow_short") else None
    if direction is None:
        return False, "Politika LONG veya SHORT yönüne izin vermeli."
    gate_symbol = str(allowed_symbols[0])
    if tolerate_healthy_plans:
        # Kapı denemesi dolu bir pariteye denk gelmesin ("yinelenen parite" yanlış engeli): boş ilk pariteyi seç.
        occupied = {
            str(item.get("symbol") or "").upper()
            for key in ("positions", "open_orders", "open_algo_orders") for item in snapshot.get(key, []) or []
            if isinstance(item, dict)
        }
        gate_symbol = next((str(item) for item in allowed_symbols if str(item).upper() not in occupied), gate_symbol)
    risk = evaluate_entry_gates(
        symbol=gate_symbol,
        signal={"direction": direction, "confidence": 100, "radar": {"trap_score": 0}},
        snapshot=snapshot,
        # Original V2 LIVE'da günlük işlem sayısı sınırı yoktur (0 = sınırsız); diğer kilitler aynen kalır.
        policy={**state["policy"], "daily_trade_limit": 0, "consecutive_loss_limit": 0} if unlimited_daily_trades else state["policy"],
        daily=daily,
        spread_bps=0.0,
        armed=True,
        active_plans=[],
        candidate_notional_usdt=0.0,
    )
    if not risk["passed"]:
        return False, f"Risk kapısı bloklu: {risk['reason']}"
    return True, "Tüm LIVE otomasyon kapıları geçti."


async def refresh_account_daily_ledger(client: Any, state: dict[str, Any]) -> dict[str, Any]:
    """Hesap geneli günlük defteri (Binance gelir geçmişi) tazeler. Okunamazsa LiveExchangeError(503): çağıran yeni girişi kapatır."""
    try:
        return await daily_ledger.refresh(client, state)
    except daily_ledger.LedgerUnavailable as exc:
        raise LiveExchangeError(f"Günlük zarar defteri doğrulanamadı; yeni giriş durdu ({exc}).", http_status=503,
                                transient_read_failure=True, check_key="daily_ledger") from exc


# Defter ısıtma: giriş kapısı defteri en fazla FRESH_SECONDS (30 sn) eski kabul eder; daha eskiyse emir anında Binance'ten
# sıralı okunur ve emir bekler. Durum sorgusu (arayüz ~15 sn'de bir çağırır) defter bu yaşı geçmeden arka planda yeniler.
# Kapı, tazelik şartı ve hata davranışı değişmez: ısıtma yalnız önbelleği önceden doldurur.
LEDGER_WARM_AGE_SECONDS = 10.0      # defter bu yaştan eskiyse arka planda yenile (FRESH_SECONDS'tan küçük olmalı)
LEDGER_WARM_BACKOFF_SECONDS = 60.0  # okuma hatasında (ör. hız sınırı) bu süre yeniden denenmez


def schedule_ledger_warmup(application: Any, credentials: tuple[str, str]) -> bool:
    """Defter eskidiyse arka planda tek bir yenileme başlatır. Aynı anda en fazla bir görev; hatada geri çekilir.
    Asla istisna fırlatmaz ve durum yanıtını beklemez. Başlattıysa True."""
    try:
        state = application.state.v25_execution
        if not state.get("connected") or not usable_live_credentials(credentials):
            return False
        warm = getattr(application.state, "v25_ledger_warm", None)
        if warm is None:
            warm = application.state.v25_ledger_warm = {"task": None, "next_at": 0.0}
        now = time.monotonic()
        task = warm.get("task")
        if (task is not None and not task.done()) or now < warm["next_at"]:
            return False
        if daily_ledger.cached(state, max_age=LEDGER_WARM_AGE_SECONDS) is not None:
            return False
        warm["next_at"] = now + LEDGER_WARM_AGE_SECONDS  # sıkı döngü koruması
        warm["task"] = asyncio.get_running_loop().create_task(_warm_daily_ledger(application, credentials, warm))
        return True
    except Exception:  # noqa: BLE001 - ısıtma en iyi çabadır; durum yanıtını asla bozmaz
        logger.info("LIVE daily ledger warm-up could not be scheduled")
        return False


async def _warm_daily_ledger(application: Any, credentials: tuple[str, str], warm: dict[str, Any]) -> None:
    try:
        client = client_for_with_credentials(application, credentials)
        result = await daily_ledger.refresh(client, application.state.v25_execution, max_age=LEDGER_WARM_AGE_SECONDS)
        if isinstance(result, dict) and result.get("stale"):  # okuma başarısız, eski defter döndü: Binance'i zorlama
            warm["next_at"] = time.monotonic() + LEDGER_WARM_BACKOFF_SECONDS
    except asyncio.CancelledError:
        raise
    except Exception:  # noqa: BLE001 - emir anında kapı defteri kendi okur; burada yalnız geri çekil
        warm["next_at"] = time.monotonic() + LEDGER_WARM_BACKOFF_SECONDS
        logger.info("LIVE daily ledger warm-up read failed; backing off")


def live_daily_metrics(state: dict[str, Any]) -> dict[str, Any]:
    metrics = daily_execution_metrics(state.get("events", []))
    ledger = daily_ledger.cached(state)
    if ledger is not None:
        # Hesap geneli doğruluk kaynağı: manuel + Grid + KAIS, stop/acil kapanış, komisyon ve fonlama dahil.
        metrics["event_realized_pnl"] = metrics.get("realized_pnl")
        metrics["realized_pnl"] = ledger["totals"]["net"]
        metrics["pnl_source"] = "BINANCE_INCOME"
        metrics["income"] = daily_ledger.public(ledger)
    plan_blocks = sum(
        1 for plan in state.get("plans", {}).values()
        if plan.get("status") == "PNL DOĞRULANIYOR" or plan.get("pnl_verified") is False
    )
    metrics["unverified_closures"] = max(int(metrics.get("unverified_closures") or 0), plan_blocks)
    return metrics


def verified_live_journal(state: dict[str, Any]) -> list[dict[str, Any]]:
    rows = []
    for plan in state.get("plans", {}).values():
        pnl = plan.get("realized_pnl")
        if plan.get("status") != "KAPANDI" or plan.get("pnl_verified") is not True:
            continue
        if isinstance(pnl, bool) or not isinstance(pnl, (int, float)) or not math.isfinite(pnl):
            continue
        rows.append({
            "id": plan["id"],
            "symbol": plan["symbol"],
            "side": plan.get("side") or {"LONG": "BUY", "SHORT": "SELL"}.get(str(plan.get("direction") or "").upper()),
            "direction": plan.get("direction"),
            "price": plan.get("exit_price"),
            "quantity": plan.get("quantity"),
            "created_at": plan.get("closed_at"),
            "opened_at": plan.get("opened_at"),
            "reason": plan.get("close_reason"),
            "source": "BINANCE LIVE",
            "kind": "LIVE_POSITION_CLOSED",
            "verified_realized": True,
            "realized_pnl": pnl,
            "initial_risk_usdt": plan.get("initial_risk_usdt"),
            "r_multiple": calculate_r_multiple(pnl, plan.get("initial_risk_usdt")),
            # Yalnız gösterim: kayıtta zaten olan alanlar. Yeni hesap, ağ çağrısı ya da emir etkisi yok.
            **_journal_display_fields(plan),
        })
    return rows


def _journal_number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _journal_display_fields(plan: dict[str, Any]) -> dict[str, Any]:
    """Master Trade işlem detayı için plan kaydındaki ham alanları güvenle aktarır.

    Kayıtta olmayan bilgi None döner; ekran bunu "Kaydedilmedi" olarak gösterir. Uydurma değer yok.
    """
    raw_targets = plan.get("targets") if isinstance(plan.get("targets"), list) else []
    targets = [_journal_number(item.get("price") if isinstance(item, dict) else item) for item in raw_targets[:3]]
    leverage = _journal_number(plan.get("applied_leverage")) or _journal_number(plan.get("leverage"))
    tp1_done = plan.get("original_tp1_complete") is True or plan.get("tp1_fill_confirmed") is True
    return {
        "planned_entry_price": _journal_number(plan.get("entry_price")),
        "stop_loss": _journal_number(plan.get("initial_stop_loss")) or _journal_number(plan.get("stop_loss")),
        "targets": targets,
        "leverage": leverage,
        "margin_usdt": _journal_number(plan.get("margin_usdt")),
        "notional_usdt": _journal_number(plan.get("notional_usdt")),
        "order_submitted_at": plan.get("created_at") if isinstance(plan.get("created_at"), str) else None,
        "breakeven_at": plan.get("breakeven_at") if isinstance(plan.get("breakeven_at"), str) else None,
        "tp1_done": tp1_done,
        "commission_usdt": _journal_number(plan.get("commission_usdt")),
        "gross_realized_pnl": _journal_number(plan.get("gross_realized_pnl")),
        "funding_included": plan.get("funding_included") is True,
    }


def public_status(application: Any, request: Request | None = None) -> dict[str, Any]:
    from .v21_demo import performance_payload

    state = application.state.v25_execution
    if request is not None:
        guard_execution_ownership(request)
    account_rate_limit_wait_seconds(state)
    consent = consent_status(state, request)
    release = readiness(application, state, request)
    raw_snapshot = state.get("snapshot") or {}
    snapshot_session_id = str(state.get("snapshot_session_id") or "")
    authorization = state.get("live_session_authorization") or {}
    owner_can_read = bool(
        request is not None
        and current_user_id(request)
        and str(authorization.get("user_id") or "") == current_user_id(request)
    )
    snapshot = raw_snapshot if owner_can_read and snapshot_session_id == authorization.get("session_id") else {}
    account_snapshot_ready = isinstance(snapshot, dict) and all(
        key in snapshot for key in ("wallet_balance", "available_balance", "positions", "open_orders")
    )
    scan_stats = state["auto"].get("last_scan_stats") or {}
    journal = verified_live_journal(state)
    from . import original_v2_live
    member = getattr(request.state, "member", None) if request is not None else None
    original_status = (
        {"original_v2_live": original_v2_live.public_config(state)}
        if isinstance(member, dict) and live_access.role_ok(member.get("role")) and original_v2_live.available()
        else {}
    )
    return {
        **original_status,
        "version": V25_VERSION,
        "mode": "LIVE_GUARD",
        "host": LIVE_REST_BASE,
        "websocket_host": LIVE_WS_BASE,
        "credentials": {"configured": bool(consent.get("fingerprint")), "fingerprint": consent.get("fingerprint"), "storage": "HESAP_KASASI" if consent.get("fingerprint") else "YOK"},
        "consent": consent,
        "authorization": {
            "valid": bool(consent.get("active")),
            "expires_at": consent.get("expires_at"),
            "reason": consent.get("reason", "EXPIRED"),
            "scope_match": bool(consent.get("scope_match")),
        },
        "connected": bool(state.get("connected")) and account_snapshot_ready and not account_rate_limit_active(state),
        "account_rate_limit": state.get("account_rate_limit"),
        "connection": state.get("connection"),
        "stream": state.get("stream"),
        "armed": is_armed(state),
        "live_lock_reason": state.get("live_lock_reason"),
        "real_trading_locked": bool(state.get("real_trading_locked", True)),
        "live_auto_trade": bool(state.get("live_auto_trade", False)),
        "reconciliation_required": bool(state.get("reconciliation_required", False)),
        "execution_state": state.get("execution_state", "LOCKED"),
        "recovery_ready": bool(state.get("recovery_ready", False)),
        "recovery_error": state.get("recovery_error"),
        "armed_until": datetime.fromtimestamp(state["armed_until"], timezone.utc).isoformat() if is_armed(state) else None,
        "auto": state["auto"],
        "scanner": {
            "last_scan_at": state["auto"].get("last_scan"),
            "scanned_symbol_count": scan_stats.get("scanned_symbol_count", len(scan_stats.get("candidate_symbols", []))),
            "candidate_symbols": scan_stats.get("candidate_symbols", scan_stats.get("selected_candidates", [])),
            "deep_analysis_symbols": scan_stats.get("deep_analysis_symbols", []),
            "candidate_count": scan_stats.get("candidate_count", scan_stats.get("deep_analysis_candidates", 0)),
            "rejection_reason_counts": scan_stats.get("rejection_reason_counts", {}),
            "rejection_reason_breakdown": scan_stats.get("rejection_reason_breakdown", {}),
            "confidence_below_min_scores": scan_stats.get("confidence_below_min_scores", []),
            "confidence_below_min_distribution": scan_stats.get("confidence_below_min_distribution", {}),
            "confidence_below_min_history": state["auto"].get("confidence_rejection_history", []),
            "signal_thresholds": scan_stats.get("signal_thresholds", {}),
            "deep_analysis_count": scan_stats.get("deep_analysis_count", len(scan_stats.get("deep_analysis_symbols", []))),
            "selected_symbols": scan_stats.get("selected_symbols", scan_stats.get("selected_candidates", [])),
            "selected_symbols_count": scan_stats.get("selected_symbols_count", len(scan_stats.get("selected_symbols", scan_stats.get("selected_candidates", [])))),
            "executed_symbols": scan_stats.get("executed_symbols", []),
            "executed_symbols_count": scan_stats.get("executed_symbols_count", len(scan_stats.get("executed_symbols", []))),
            "last_skip_reason": state["auto"].get("last_skip_reason"),
            "last_cycle_stage": state["auto"].get("last_cycle_stage"),
        },
        "auto_session_until": datetime.fromtimestamp(float(state["auto"].get("session_until") or 0), timezone.utc).isoformat() if auto_session_is_active(state) else None,
        "policy": state["policy"],
        "policy_digest": policy_digest(state["policy"]),
        "policy_acknowledged": state.get("policy_ack_digest") == policy_digest(state["policy"]),
        "reconciliation_diagnostic": latest_reconciliation_diagnostic(state),
        "last_order_error": state.get("last_order_error"),
        "heartbeat": state.get("heartbeat"),
        "trade_review": state.get("trade_review"),
        "readiness": release,
        "account": {"wallet_balance": snapshot.get("wallet_balance"), "available_balance": snapshot.get("available_balance"), "unrealized_pnl": snapshot.get("unrealized_pnl"), "positions": snapshot.get("positions", []), "open_orders": snapshot.get("open_orders", []), "open_algo_orders": snapshot.get("open_algo_orders", []), "hedge_mode": snapshot.get("hedge_mode")},
        "daily": live_daily_metrics(state),
        "journal": journal,
        "performance": performance_payload({"journal": journal}, demo_only=False),
        "daily_performance": performance_payload({"journal": journal}, "daily", demo_only=False),
        "plans": [
            {**plan, "exchange_protection": exchange_protection_view(plan, snapshot) if account_snapshot_ready else {"stop": False, "tp1": False, "tp3": False}}
            for plan in visible_live_plans(state)
        ],
        "events": state.get("events", [])[:80],
        "manual_daily_limit": manual_daily_limit_view(state),
        "manual_hedge": {"available": True, "enabled": bool(state.get("manual_hedge"))},
        "manual_intro": manual_intro_view(state),
        "emergency": state.get("emergency"),
        "withdrawals_supported": False,
        "secret_inputs_in_browser": False,
        "profit_guaranteed": False,
    }


async def live_candles(client: BinanceLiveClient, symbol: str, interval: str, limit: int = 260) -> tuple[list[dict[str, float]], int]:
    from .binance_kline_stream import KlineStreamUnavailable

    application_state = getattr(getattr(client, "application", None), "state", None)
    stream = getattr(application_state, "original_kline_stream", None)
    if stream is not None and stream.is_subscribed(symbol, interval):
        try:
            rows = await stream.get_candles(
                symbol,
                interval,
                limit,
                lambda params: client.public_get("/fapi/v1/klines", params),
            )
        except KlineStreamUnavailable as exc:
            raise LiveRateLimitError(
                "Binance geçici engeli sürüyor; eksik mum verisi nedeniyle tarama bekletildi.",
                retry_after=exc.retry_after,
                exchange_code=-1003,
            ) from exc
    else:
        rows = await client.public_get("/fapi/v1/klines", {"symbol": symbol, "interval": interval, "limit": limit})
    candles: list[dict[str, float]] = []
    last_open_time = 0
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, list) or len(row) < 6:
            continue
        candles.append({"time": int(row[0] / 1000), "open": float(row[1]), "high": float(row[2]), "low": float(row[3]), "close": float(row[4]), "volume": float(row[5])})
        last_open_time = int(row[0])
    observation.emit("candles", symbol=symbol, interval=interval, rows=rows if isinstance(rows, list) else [], as_of=time.time())
    return candles, last_open_time


async def canonical_live_decision(
    application: Any,
    client: BinanceLiveClient,
    symbol: str,
    interval: str,
    primary_candles: list[dict[str, float]] | None = None,
    policy: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run the side-effect-free canonical decision before live account gates."""
    from .main import canonical_historical_decision

    if interval != "15m":
        return {"decision": "WAIT", "symbol": symbol, "entry_eligible": False, "reason": "CANONICAL_BASE_INTERVAL_REQUIRES_15M"}

    frames: dict[str, list[dict[str, float]]] = {interval: primary_candles} if primary_candles is not None else {}
    for timeframe in (interval, "1h", "4h"):
        if timeframe not in frames:
            frames[timeframe], _ = await asyncio.wait_for(
                live_candles(client, symbol, timeframe),
                timeout=ANALYSIS_TIMEOUT_SECONDS,
            )
    fifteen = frames.get("15m", frames.get(interval, []))
    if len(fifteen) < 2:
        return {"decision": "WAIT", "symbol": symbol, "entry_eligible": False, "reason": "INSUFFICIENT_CLOSED_CANDLES"}
    decision_time = int(fifteen[-1]["time"])
    return canonical_historical_decision(
        symbol,
        frames,
        decision_time,
        required_intervals=("15m", "1h", "4h"),
        historical_policy_override={
            "confidence_threshold": int((policy or {}).get("min_confidence", configured_min_confidence())),
            "mtf_allow_either_timeframe": bool((policy or {}).get("mtf_allow_either_timeframe", False)),
        },
    )


def live_plan_execution_outcome(plan: dict[str, Any]) -> tuple[str, str]:
    symbol = str(plan.get("symbol") or "LIVE")
    status = str(plan.get("status") or "")
    if plan.get("stop_install_failed") or status in {"STOP BAŞARISIZ · KAPATILIYOR", "GÜVENLİK İÇİN KAPATILDI"}:
        if plan.get("safety_close_status") == "NO_POSITION":
            return "SAFETY_CLOSE_NO_POSITION", f"{symbol}: Stop kurulamadı; güncel borsa okumasında açık pozisyon bulunmadı."
        return "SAFETY_CLOSE_REQUESTED", f"{symbol}: Stop doğrulanamadı; reduce-only güvenlik kapatması ele alındı, kapanış doğrulaması bekleniyor."
    if plan.get("protection_state") == "UNKNOWN" or plan.get("provenance_state") == "BROKEN":
        return "PROTECTION_UNKNOWN", f"{symbol}: Pozisyon sahipliği veya koruma doğrulanamadı; durum UNKNOWN."
    if not plan.get("stop_algo_id") or (not plan.get("stop_verified_at") and plan.get("protection_state") != "MATCHED"):
        return "PROTECTION_PENDING", f"{symbol}: giriş kabul edildi; dolum/Stop doğrulaması bekleniyor."
    if plan.get("tp_protection_state") == "UNPROTECTED" or plan.get("monitoring_targets"):
        return "TP_UNPROTECTED", f"{symbol}: Stop doğrulandı; TP KORUMASIZ (izleme otomatik kapanış değildir)."
    if plan.get("tp_protection_state") == "NO_TARGETS":
        return "PROTECTED_ENTRY", f"{symbol} {plan.get('direction') or ''}: giriş kabul edildi; kullanıcı isteğiyle hedefsiz, Stop korumada."
    if plan.get("tp_protection_state") == "EXCHANGE_BACKED":
        return "PROTECTED_ENTRY", f"{symbol} {plan.get('direction') or ''}: giriş kabul edildi; Stop doğrulandı ve TP emirleri borsada kuruldu."
    return "TP_PENDING", f"{symbol}: Stop doğrulandı; TP koruması henüz doğrulanmadı."


def symbol_occupancy_status(snapshot: dict[str, Any], symbol: str) -> tuple[bool, bool, str]:
    normalized = normalize_symbol(symbol)
    collections = ("positions", "open_orders", "open_algo_orders")
    if any(not isinstance(snapshot.get(key), list) for key in collections):
        return False, False, "Açık pozisyon/emir verisi doğrulanamadı; sembol ayarı değiştirilmedi."
    if snapshot.get("open_algo_orders_available") is not True:
        return False, False, "Açık algo emir verisi doğrulanamadı; sembol ayarı değiştirilmedi."
    names = {"positions": "pozisyon", "open_orders": "emir", "open_algo_orders": "koşullu emir (stop/hedef)"}
    found: list[str] = []
    for collection in collections:
        rows = [row for row in snapshot[collection] if isinstance(row, dict) and normalize_symbol(row.get("symbol")) == normalized]
        if rows:
            kinds = sorted({str(row.get("type") or row.get("orderType") or "").upper() for row in rows} - {""})
            found.append(f"{len(rows)} {names[collection]}" + (f" ({', '.join(kinds)})" if kinds else ""))
    if found:
        # Hangi kayıt yüzünden engellendiği görünsün: kullanıcı Binance'te neyi kontrol edeceğini bilsin.
        return True, True, f"{normalized} üzerinde açık kayıt var: {'; '.join(found)}. Sembol ayarı değiştirilmedi."
    return True, False, f"{normalized} için açık pozisyon veya emir bulunmuyor."


def _order_mark(timer: dict[str, Any], stage: str) -> str:
    """Emir akışında her aşamanın süresini kaydeder (teşhis; akışı değiştirmez)."""
    now = time.monotonic()
    timer["marks"].append((timer.get("stage"), now - timer["last"]))
    timer["last"], timer["stage"] = now, stage
    return stage


def _order_timing_report(timer: dict[str, Any], symbol: str, state: dict[str, Any] | None = None) -> None:
    try:
        now = time.monotonic()
        marks = [*timer["marks"], (timer.get("stage"), now - timer["last"])]
        total = now - timer["start"]
        parts = " ".join(f"{name}={seconds * 1000:.0f}ms" for name, seconds in marks if seconds >= 0.05)
        level = logging.WARNING if total >= 8 else logging.INFO
        logger.log(level, "ORDER_TIMING symbol=%s total_ms=%.0f %s", symbol, total * 1000, parts)
        if state is not None and total >= 4:
            # Yavaş emir: hangi adımın ne kadar sürdüğü "Son olaylar" akışında görünür (teşhis).
            add_event(state, "LIVE_ORDER_TIMING", f"{symbol} emri {total:.0f} sn sürdü: {parts}"[:240], symbol=symbol)
    except Exception:  # noqa: BLE001 - teşhis hatası emri etkilemez
        pass


async def execute_live_order(
    application: Any,
    body: LiveOrderRequest,
    *,
    source: str,
    allowed_symbols: list[str] | None = None,
    request: Request | None = None,
    credentials: tuple[str, str] | None = None,
    cycle_candidates: list[dict[str, Any]] | None = None,
    strategy_result: StrategyResult | None = None,
) -> dict[str, Any]:
    from . import original_v2_live
    original_entry = source == original_v2_live.SOURCE
    automatic_entry = source == "V25_AUTO" or original_entry
    state = application.state.v25_execution
    if request is not None:
        execution_owner(request)
    original_v2_live.require_fill_unlocked(state)
    guard_new_entry(getattr(application.state, "maintenance", None))
    if not state.get("recovery_ready", False):
        raise HTTPException(503, "Canlı durum kurtarma tamamlanmadı; yeni emir gönderilmedi.")
    if automatic_entry and not auto_session_active(state):
        raise HTTPException(423, "Bir saatlik gözetimli canlı otomasyon oturumu kapalı veya süresi doldu.")
    if not automatic_entry and not is_armed(state):
        raise HTTPException(423, "24 saatlik canlı emir kilidi kapalı veya süresi doldu.")
    if live_execution_blocked(state):
        raise HTTPException(423, "Canlı yürütme kilitli; acil durum veya belirsiz emir uzlaştırması tamamlanmadı.")
    if state.get("real_trading_locked") is not False:
        raise HTTPException(423, "Gerçek işlem kilidi kapalı; disarm veya fail-closed state sonrası yeni canlı giriş gönderilmedi.")
    entry_checks: list[dict[str, Any]] = []
    if automatic_entry and credentials is None:
        credentials = await auto_session_credentials(application, state, check_results=entry_checks)
        if not usable_live_credentials(credentials):
            record_live_entry_check(entry_checks, "api_key_validation", False, "Güncel LIVE API anahtarı doğrulanamadı.", symbol=body.symbol)
            raise HTTPException(423, "Canlı API bağlantısı aktif değil; otomasyon credential doğrulaması başarısız.")
    credentials_valid = usable_live_credentials(credentials)
    record_live_entry_check(
        entry_checks,
        "api_key_validation",
        credentials_valid,
        "LIVE API anahtar biçimi doğrulandı." if credentials_valid else "LIVE API anahtarı eksik veya geçersiz.",
        symbol=body.symbol,
    )
    initial_readiness = readiness_for(application, state, request, credentials)
    for gate in initial_readiness.get("gates", []):
        if isinstance(gate, dict):
            gate_key = "".join(char for char in str(gate.get("key") or "readiness") if char.isalnum() or char == "_")[:48]
            record_live_entry_check(
                entry_checks,
                f"readiness_{gate_key or 'gate'}",
                gate.get("passed") is True,
                str(gate.get("detail") or gate.get("label") or "Canlı yayın kapısı değerlendirilmedi."),
                symbol=body.symbol,
            )
    if not initial_readiness["ready"]:
        if not initial_readiness.get("gates"):
            record_live_entry_check(entry_checks, "entry_readiness", False, "Canlı yayın kapılarından biri hazır değil.", symbol=body.symbol)
        raise HTTPException(423, "Canlı yayın kapıları tamamlanmadı; emir gönderilmedi.")
    submission_started = False
    recorded_intent_id: str | None = None
    reservation_token: str | None = None
    reservation_plan: dict[str, Any] | None = None
    reservation_filled = False
    order_timer = {"start": time.monotonic(), "last": time.monotonic(), "stage": "BASLANGIC", "marks": []}
    observation_stage = _order_mark(order_timer, "SIGNED_ACCOUNT_ACCESS")
    # Giriş kendini bu sembolün girişi olarak bildirir: başka sembolün kapat/stop/hedef işlemleri onu beklemez.
    async with entry_guard(state, str(body.symbol or "").upper().replace("/", "") or None):
        try:
            state["last_order_error"] = None
            original_v2_live.require_fill_unlocked(state)
            if source == "V25_AUTO":
                ensure_live_auto_symbol_allowed(state, normalize_symbol(body.symbol))
            manual_symbol_scope = [] if source == "MANUAL" else live_auto_symbol_scope(state) if source == "V25_AUTO" else allowed_symbols
            client = client_for_with_credentials(application, credentials, request)
            snapshot = await account_snapshot(client)
            record_live_entry_check(entry_checks, "signed_account_access", True, "Binance hesap snapshot'ı imzalı API isteğiyle alındı.", symbol=body.symbol)
            # Hedge: yalnız manuel emir. Karar ve borsaya emir bu tarafın görünümüyle; ortak risk hesabı tüm hesapla yapılır.
            side = body.direction if source == "MANUAL" and state.get("manual_hedge") and snapshot.get("hedge_mode") else None
            account_client, account_view = client, snapshot
            if side:
                client = client.side_view(side)
                snapshot = hedge_entry_snapshot(snapshot, normalize_symbol(body.symbol), side)
            observation_stage = _order_mark(order_timer, "ACCOUNT_MODE")
            # Manuel emirde günlük işlem SAYISI ve ardışık kayıp SAYISI sınırı yok (Original V2 LIVE ile aynı);
            # günlük kayıp kilidi, açık zarar kilidi ve diğer kapılar aynen kalır.
            entry_policy = {**state["policy"], "daily_trade_limit": 0, "consecutive_loss_limit": 0} if source == "MANUAL" else state["policy"]
            # Manuel: kullanıcı bugün kendi günlük zarar sınırını seçtiyse o geçerli; "sınır yok" seçtiyse günlük zarar kapıları uygulanmaz.
            manual_day_record = manual_daily_limit_today(state) if source == "MANUAL" else None
            manual_day_limit: float | None = None
            if manual_day_record is not None:
                manual_day_limit = manual_daily_limit_usdt(manual_day_record, (state.get("snapshot") or {}).get("wallet_balance"))
                entry_policy = {**entry_policy, "daily_loss_limit": manual_day_limit if manual_day_limit is not None else HARD_MAX_DAILY_LOSS_USDT}
            if original_entry:
                observation_stage = _order_mark(order_timer, "ORIGINAL_ACCOUNT_AUTHORIZATION")
                await original_v2_live.check_entry(application, client, state, snapshot)
                if strategy_result is None or normalize_symbol(body.symbol) != strategy_result.signal.symbol:
                    raise LiveExchangeError("Original V2 sunucu sinyali doğrulanamadı.", http_status=423)
                if strategy_result.signal.decision_time != int(time.time()) // 900 * 900:
                    raise LiveExchangeError("Original V2 kapalı mum kararı güncel değil.", http_status=423)
                entry_policy = original_v2_live.execution_policy(state, snapshot)
                manual_symbol_scope = entry_policy["allowed_symbols"]
                observation_stage = _order_mark(order_timer, "ACCOUNT_MODE")
            if source != "MANUAL" and state.get("real_trading_locked") is not False:
                raise LiveExchangeError("Gerçek işlem kilidi kapalı; açık canlı onay olmadan emir gönderilmedi.", http_status=423)
            if automatic_entry and state.get("live_auto_trade") is not True:
                raise LiveExchangeError("Canlı otomasyon açık değil; otomatik emir gönderilmedi.", http_status=423)
            one_way_mode = not bool(snapshot.get("hedge_mode"))
            record_live_entry_check(
                entry_checks,
                "one_way_mode",
                one_way_mode,
                "Binance hesabı One-way modunda." if one_way_mode else "Binance hesabı Hedge modunda; yeni girişe izin verilmiyor.",
                symbol=body.symbol,
            )
            if not one_way_mode:
                raise LiveExchangeError("Canlı hesap One-way / Tek Yön modunda olmalı.", http_status=409, check_key="one_way_mode")
            multi_assets_disabled = not bool(snapshot.get("multi_assets_mode"))
            record_live_entry_check(
                entry_checks,
                "multi_assets_mode",
                multi_assets_disabled,
                "Multi-Assets modu kapalı." if multi_assets_disabled else "Multi-Assets modu açık; yeni girişe izin verilmiyor.",
                symbol=body.symbol,
            )
            if not multi_assets_disabled:
                raise LiveExchangeError("Canlı hesap Multi-Assets modunda olmamalı.", http_status=409, check_key="multi_assets_mode")
            validate_live_isolated_snapshot(snapshot, state["policy"])
            symbol = normalize_symbol(body.symbol)
            await refresh_account_daily_ledger(client, state)
            daily = live_daily_metrics(state)
            manual_signal = {"direction": body.direction, "confidence": 100, "radar": {"trap_score": 0}}
            current_spread = await spread_bps(client, symbol)
            observation.emit("candidate", symbol=symbol, spread_bp=current_spread, snapshot=snapshot,
                         cycle_candidates=cycle_candidates)
            observation_stage = _order_mark(order_timer, "ENTRY_GATES")
            # Manuel emirde makas kapısı uygulanmaz; yeniden okumak için beklemek emri boşuna geciktirirdi.
            if source != "MANUAL" and current_spread > float(entry_policy["max_spread_bps"]):
                await asyncio.sleep(0.25)
                current_spread = await spread_bps(client, symbol)
            guard = evaluate_entry_gates(
                symbol=symbol,
                signal=manual_signal,
                snapshot=snapshot,
                policy=entry_policy,
                daily=daily,
                spread_bps=current_spread,
                armed=True,
                allowed_symbols=manual_symbol_scope,
                active_plans=hedge_entry_plans(state, symbol, side),
                candidate_notional_usdt=body.margin_usdt * body.leverage,
                cycle_candidates=cycle_candidates,
                enforce_spread=source != "MANUAL",
                enforce_exposure=source != "MANUAL",
            )
            for gate in guard.get("gates", []):
                if isinstance(gate, dict):
                    key = "".join(char for char in str(gate.get("key") or "risk") if char.isalnum() or char == "_")[:48]
                    record_live_entry_check(
                        entry_checks,
                        f"risk_{key or 'gate'}",
                        gate.get("passed") is True,
                        str(gate.get("detail") or guard.get("reason") or "Canlı risk kapısı değerlendirilmedi."),
                        symbol=symbol,
                    )
            if not guard["passed"]:
                failed = next(gate for gate in guard["gates"] if not gate["passed"])
                observation.emit("candidate", symbol=symbol, actual_gates=guard["gates"], first_reject=failed["key"].upper())
                prefix = "Canlı yön risk kapısı" if failed["key"] in {"same_direction_positions", "direction_exposure"} else "Canlı risk kapısı"
                raise LiveExchangeError(f"{prefix}: {guard['reason']}", http_status=409, check_key=f"risk_{failed['key']}")
            observation_stage = _order_mark(order_timer, "AVAILABLE_BALANCE")
            collateral_available = float(snapshot.get("available_balance") or 0) >= body.margin_usdt
            record_live_entry_check(
                entry_checks,
                "available_collateral",
                collateral_available,
                "Kullanılabilir teminat istenen marjini karşılıyor." if collateral_available else "Kullanılabilir teminat istenen marjinden düşük.",
                symbol=symbol,
            )
            if not collateral_available:
                raise LiveExchangeError("Canlı hesap kullanılabilir bakiyesi seçilen marjinden düşük.", http_status=409, check_key="available_collateral")
            observation_stage = _order_mark(order_timer, "SIZING")
            spec = (
                await original_v2_live.build_spec(client, strategy_result, state, snapshot, check_results=entry_checks) if original_entry
                else await build_live_spec(client, body, entry_policy, allowed_symbols=manual_symbol_scope, check_results=entry_checks,
                                           manual_targets=source == "MANUAL")
            )
            if original_entry:
                guard = evaluate_entry_gates(
                    symbol=symbol, signal=original_v2_pullback.gate_signal(strategy_result), snapshot=snapshot,
                    policy=entry_policy, daily=daily, spread_bps=current_spread, armed=True,
                    allowed_symbols=manual_symbol_scope, active_plans=list(state.get("plans", {}).values()),
                    candidate_notional_usdt=spec["notional_usdt"], cycle_candidates=cycle_candidates,
                )
                for gate in guard.get("gates", []):
                    if isinstance(gate, dict):
                        key = "".join(char for char in str(gate.get("key") or "risk") if char.isalnum() or char == "_")[:48]
                        record_live_entry_check(
                            entry_checks,
                            f"risk_{key or 'gate'}",
                            gate.get("passed") is True,
                            str(gate.get("detail") or guard.get("reason") or "Original V2 risk kapısı değerlendirilmedi."),
                            symbol=symbol,
                        )
                if not guard["passed"] or float(snapshot["available_balance"]) < spec["margin_usdt"]:
                    failed = next((gate for gate in guard.get("gates", []) if not gate.get("passed")), None)
                    failed_key = f"risk_{failed['key']}" if failed else "available_collateral"
                    raise LiveExchangeError(f"Original V2 risk/bakiye kapısı: {guard['reason']}", http_status=409, check_key=failed_key)
            observation.emit("candidate", symbol=symbol, spec=spec, actual_gates=guard["gates"])
            spec_collateral_available = float(snapshot.get("available_balance") or 0) >= float(spec["margin_usdt"])
            record_live_entry_check(
                entry_checks,
                "available_collateral",
                spec_collateral_available,
                "Kullanılabilir teminat hesaplanan marjini karşılıyor." if spec_collateral_available else "Kullanılabilir teminat hesaplanan marjinden düşük.",
                symbol=symbol,
            )
            if not spec_collateral_available:
                raise LiveExchangeError("Canlı hesap kullanılabilir bakiyesi hesaplanan marjinden düşük.", http_status=409, check_key="available_collateral")
            observation_stage = _order_mark(order_timer, "PROTECTION_READINESS")
            validate_protection_readiness(spec, entry_policy)
            record_live_entry_check(entry_checks, "protection_readiness", True, "Stop ve TP koruma parametreleri hazır.", symbol=symbol)
            observation_stage = _order_mark(order_timer, "SYMBOL_OCCUPANCY")
            occupancy_verified, symbol_occupied, occupancy_detail = symbol_occupancy_status(snapshot, spec["symbol"])
            record_live_entry_check(entry_checks, "symbol_occupancy", occupancy_verified and not symbol_occupied, occupancy_detail, symbol=symbol)
            if not occupancy_verified or symbol_occupied:
                raise LiveExchangeError(occupancy_detail, http_status=409, check_key="symbol_occupancy")
            if grid_symbol_busy(application, state, request, spec["symbol"]):
                detail = f"{normalize_symbol(spec['symbol'])} üzerinde çalışan bir grid var; aynı coinde ayrıca işlem açılmaz."
                record_live_entry_check(entry_checks, "grid_occupancy", False, detail, symbol=symbol)
                raise LiveExchangeError(detail, http_status=409, check_key="grid_occupancy")
            observation_stage = _order_mark(order_timer, "ACCOUNT_RESERVATION")
            breakdown = None
            reservation_owner_id = live_reservation_owner(state, request)
            try:
                await reconcile_account_reservations(account_client, state, reservation_owner_id, account_view if side else snapshot)
                budget = shared_daily_budget(application, state, request, account_view if side else snapshot,
                                             limit_override=(manual_day_limit if manual_day_limit is not None else 0.0) if manual_day_record is not None else None)
                breakdown = budget.pop("breakdown", None)
                reservation_token = account_reservations.reserve(
                    reservation_owner_id, source, spec["symbol"], float(spec["estimated_stop_loss_usdt"]),
                    strict=bool(budget.pop("strict", False)), **budget)
            except (account_reservations.ReservationConflict, account_reservations.ReservationUnavailable, AccountRiskUnknown) as exc:
                text = str(exc)
                if breakdown and getattr(exc, "kind", "") == "risk":
                    text = (f"Hesap risk bütçesi yetmiyor: bugünkü zarar {breakdown['loss_today']:.2f} + açık pozisyon riski "
                            f"{breakdown['open_position_risk']:.2f} + Grid {breakdown['grid_risk']:.2f} USDT, limit {breakdown['limit']:.2f}. {text}")
                record_live_entry_check(entry_checks, "account_reservation", False, text, symbol=symbol)
                blocked = isinstance(exc, (account_reservations.ReservationUnavailable, AccountRiskUnknown)) or getattr(exc, "kind", "") == "reconcile"
                check_key = "account_risk" if isinstance(exc, AccountRiskUnknown) or getattr(exc, "kind", "") == "risk" else "account_reservation"
                raise LiveExchangeError(text, http_status=503 if blocked else 409, check_key=check_key) from exc
            record_live_entry_check(entry_checks, "account_reservation", True, "Coin ve ortak risk rezervasyonu alındı.", symbol=symbol)
            observation_stage = _order_mark(order_timer, "SYMBOL_OCCUPANCY")
            if automatic_entry:
                observation_stage = _order_mark(order_timer, "FRESH_CREDENTIALS")
                fresh_credentials = await fresh_auto_submission_credentials(application, state, check_results=entry_checks)
                if not usable_live_credentials(fresh_credentials):
                    failed = next((item for item in reversed(entry_checks) if not item["passed"]), None)
                    failed_check = failed["check"] if failed else "fresh_live_credentials"
                    if failed is None:
                        record_live_entry_check(entry_checks, failed_check, False, "Gönderim öncesi taze API yetkisi doğrulanamadı.", symbol=symbol)
                    raise LiveExchangeError(
                        failed["detail"] if failed else "Gönderim öncesi taze API yetkisi doğrulanamadı.",
                        http_status=423,
                        check_key=failed_check,
                    )
                credentials = fresh_credentials
                client = client_for_with_credentials(application, credentials, request)
                observation_stage = _order_mark(order_timer, "FRESH_ACCOUNT_SNAPSHOT")
                fresh_snapshot = await account_snapshot(client)
                record_live_entry_check(entry_checks, "signed_account_access", True, "Gönderim öncesi taze Binance hesap snapshot'ı alındı.", symbol=symbol)
                if original_entry:
                    observation_stage = _order_mark(order_timer, "FRESH_ORIGINAL_GATES")
                    await original_v2_live.check_entry(application, client, state, fresh_snapshot)
                    entry_policy = original_v2_live.execution_policy(state, fresh_snapshot)
                one_way_mode = not bool(fresh_snapshot.get("hedge_mode"))
                record_live_entry_check(
                    entry_checks, "one_way_mode", one_way_mode,
                    "Taze hesap snapshot'ı One-way modunda." if one_way_mode else "Taze hesap snapshot'ında Hedge modu açık.",
                    symbol=symbol,
                )
                if not one_way_mode:
                    raise LiveExchangeError("Taze Binance hesabı One-way / Tek Yön modunda değil.", http_status=409, check_key="one_way_mode")
                multi_assets_disabled = not bool(fresh_snapshot.get("multi_assets_mode"))
                record_live_entry_check(
                    entry_checks, "multi_assets_mode", multi_assets_disabled,
                    "Taze hesap snapshot'ında Multi-Assets modu kapalı." if multi_assets_disabled else "Taze hesap snapshot'ında Multi-Assets modu açık.",
                    symbol=symbol,
                )
                if not multi_assets_disabled:
                    raise LiveExchangeError("Taze Binance hesabında Multi-Assets modu açık.", http_status=409, check_key="multi_assets_mode")
                validate_live_isolated_snapshot(fresh_snapshot, state["policy"])
                fresh_collateral_available = float(fresh_snapshot.get("available_balance") or 0) >= float(spec["margin_usdt"])
                record_live_entry_check(
                    entry_checks, "available_collateral", fresh_collateral_available,
                    "Taze kullanılabilir teminat hesaplanan marjini karşılıyor." if fresh_collateral_available else "Taze kullanılabilir teminat hesaplanan marjinden düşük.",
                    symbol=symbol,
                )
                if not fresh_collateral_available:
                    raise LiveExchangeError("Taze hesap bakiyesi hesaplanan marjinden düşük; emir gönderilmedi.", http_status=409, check_key="available_collateral")
                if original_entry:
                    fresh_risk_passed = float(spec["estimated_stop_loss_usdt"]) <= float(entry_policy["max_loss_per_trade"]) + 1e-8
                    record_live_entry_check(
                        entry_checks, "risk_budget", fresh_risk_passed,
                        "Taze Original V2 risk bütçesi geçerli." if fresh_risk_passed else "Taze Original V2 risk bütçesi hesaplanan kaybı karşılamıyor.",
                        symbol=symbol,
                    )
                    if not fresh_risk_passed:
                        raise LiveExchangeError("Original V2 güncel risk bütçesi düştü; emir gönderilmedi.", http_status=423, check_key="risk_budget")
                fresh_occupancy_verified, fresh_symbol_occupied, fresh_occupancy_detail = symbol_occupancy_status(fresh_snapshot, spec["symbol"])
                record_live_entry_check(
                    entry_checks, "symbol_occupancy",
                    fresh_occupancy_verified and not fresh_symbol_occupied,
                    fresh_occupancy_detail,
                    symbol=symbol,
                )
                if not fresh_occupancy_verified or fresh_symbol_occupied:
                    raise LiveExchangeError(fresh_occupancy_detail, http_status=409, check_key="symbol_occupancy")
                fresh_directional_checks = directional_entry_gates(
                    symbol=spec["symbol"], direction=spec["direction"], snapshot=fresh_snapshot,
                    policy=entry_policy, active_plans=list(state.get("plans", {}).values()),
                    cycle_candidates=cycle_candidates, candidate_notional_usdt=spec["notional_usdt"],
                )
                for gate in fresh_directional_checks:
                    record_live_entry_check(
                        entry_checks,
                        f"risk_{gate.key}",
                        gate.passed,
                        gate.detail,
                        symbol=symbol,
                    )
                failed_fresh_gate = next((gate for gate in fresh_directional_checks if not gate.passed), None)
                if failed_fresh_gate is not None:
                    raise LiveExchangeError(
                        f"Canlı yön risk kapısı: {failed_fresh_gate.detail}",
                        http_status=409,
                        check_key=f"risk_{failed_fresh_gate.key}",
                    )
                snapshot = fresh_snapshot
            if side:
                other = next((row for row in account_view.get("positions", [])
                              if normalize_symbol(str(row.get("symbol") or "")) == spec["symbol"] and hedge_side(row) not in (None, side)), None)
                if other is not None and other.get("leverage") and int(other["leverage"]) != int(spec["leverage"]):
                    detail = f"{spec['symbol']} karşı tarafta {other['leverage']}x açık; Binance'te kaldıraç coin başınadır, aynı kaldıracı seç."
                    record_live_entry_check(entry_checks, "leverage", False, detail, symbol=symbol)
                    raise LiveExchangeError(detail, http_status=409, check_key="leverage")
            observation_stage = _order_mark(order_timer, "ISOLATED_MARGIN")
            try:
                expected_margin_type = await set_live_isolated_margin(client, spec["symbol"])
            except (LiveExchangeError, BinanceDemoError) as exc:
                record_live_entry_check(entry_checks, "isolated_margin", False, sanitized_exception_message(exc), symbol=symbol)
                raise
            if expected_margin_type != "ISOLATED":
                record_live_entry_check(entry_checks, "isolated_margin", False, "Borsa sembol marjin modunu ISOLATED olarak doğrulamadı.", symbol=symbol)
                raise LiveExchangeError("Isolated marjin uygulanamadı; canlı giriş reddedildi.", http_status=409, check_key="isolated_margin")
            record_live_entry_check(entry_checks, "isolated_margin", True, "Sembol marjin modu ISOLATED olarak ayarlandı/doğrulandı.", symbol=symbol)
            observation_stage = _order_mark(order_timer, "LEVERAGE")
            try:
                leverage_audit = await apply_live_verified_leverage(
                    client,
                    spec["symbol"],
                    spec["leverage"],
                    expected_margin_type=expected_margin_type,
                )
            except (LiveExchangeError, BinanceDemoError) as exc:
                record_live_entry_check(entry_checks, "leverage", False, sanitized_exception_message(exc), symbol=symbol)
                raise
            leverage_verified = (
                str(leverage_audit.get("margin_type") or "").upper() == "ISOLATED"
                and float(leverage_audit.get("applied_leverage") or 0) == float(spec["leverage"])
            )
            record_live_entry_check(
                entry_checks,
                "leverage",
                leverage_verified,
                f"Borsa kaldıracı {spec['leverage']}x ve marjin modu ISOLATED olarak doğrulandı." if leverage_verified else "Borsa kaldıracı veya marjin modu istenen değerle eşleşmedi.",
                symbol=symbol,
            )
            if not leverage_verified:
                raise LiveExchangeError("Borsa isolated marjini veya kaldıraç değerini doğrulamadı; canlı giriş reddedildi.", http_status=409, check_key="leverage")
            observation_stage = _order_mark(order_timer, "LIQUIDATION_BUFFER")
            if spec.get("no_stop"):
                if source != "MANUAL":
                    raise LiveExchangeError("Stopsuz emir yalnız manuel emirde açılabilir.", http_status=422)
                spec["liquidation_guard"] = {"verified": False, "skipped": "NO_STOP"}
                record_live_entry_check(entry_checks, "liquidation_risk", True, "Stopsuz emir: likidasyon tamponu stop'a göre hesaplanamaz; kullanıcı riski kabul etti.", symbol=symbol)
            else:
                spec["liquidation_guard"] = await live_liquidation_risk(client, spec, entry_policy)
                record_live_entry_check(entry_checks, "liquidation_risk", True, "Likidasyon mesafesi ve risk tamponu doğrulandı.", symbol=symbol)
            intent_id = body.intent_id or f"manual-{uuid.uuid4().hex}"
            client_id = client_id_for("ENTRY", intent_id)
            existing_exposure = sum(
                position_notional_usdt(item)
                for item in (account_view if side else snapshot).get("positions", [])
                if isinstance(item, dict)
            )
            failed_gate_keys = {item["key"] for item in guard["gates"] if not item["passed"]}
            serializable_spec = {
                "symbol": spec["symbol"], "direction": spec["direction"], "order_type": spec["order_type"],
                "entry_price": spec["entry_price"], "quantity": spec["quantity"],
                "margin_usdt": spec["margin_usdt"], "notional_usdt": spec["notional_usdt"],
                "leverage": spec["leverage"], "stop_loss": spec["stop_loss"],
                "targets": list(spec["targets"]), "step": decimal_text(spec["step"]),
                "min_qty": decimal_text(spec["min_qty"]),
                "min_notional": decimal_text(spec["min_notional"]) if spec.get("min_notional") is not None else None,
                "initial_risk_usdt": initial_entry_risk_usdt(spec) if spec.get("stop_loss") else None,
                "liquidation_guard": spec["liquidation_guard"],
            }
            if side:
                spec["position_side"] = serializable_spec["position_side"] = side
            if spec.get("no_stop"):
                serializable_spec["no_stop"] = True
            if spec.get("no_targets"):
                serializable_spec["no_targets"] = True
            if source == "MANUAL":
                serializable_spec.update({key: spec[key] for key in ("tp1_fraction", "tp2_fraction", "good_till_ms", "limit_expiry_minutes") if spec.get(key) is not None})
            if original_entry:
                serializable_spec.update({key: spec[key] for key in (
                    "initial_stop_loss", "initial_quantity", "original_risk_budget", "original_cost_bps",
                )})
                if spec.get("tp1_fraction") is not None:
                    serializable_spec["tp1_fraction"] = str(spec["tp1_fraction"])
            audit_snapshot = MappingProxyType({
                "decision_id": intent_id,
                "timestamp": now_iso(),
                "mode": "LIVE",
                "symbol": spec["symbol"],
                "side": spec["side"],
                "position_side": side or "BOTH",
                "quantity": spec["quantity"],
                "leverage": spec["leverage"],
                "margin_usdt": spec["margin_usdt"],
                "estimated_notional_usdt": spec["notional_usdt"],
                "stop_loss": spec["stop_loss"],
                "tp_levels": list(spec["targets"]),
                "risk_amount_usdt": spec["estimated_stop_loss_usdt"],
                "exposure_usdt": existing_exposure + spec["notional_usdt"],
                "exposure_limit_usdt": state["policy"]["max_total_exposure_usdt"],
                "active_plan_conflict": "active_plan" in failed_gate_keys,
                "protection_readiness": True,
                "lock_state": bool(state.get("real_trading_locked", True)),
                "order_parameters": {
                    "type": spec["order_type"],
                    "entry_price": spec["entry_price"],
                    "stop_loss": spec["stop_loss"],
                    "targets": list(spec["targets"]),
                },
            })
            add_event(state, "LIVE_DECISION_AUDIT", "Canlı emir öncesi değişmez karar özeti oluşturuldu.", symbol=spec["symbol"], decision_id=intent_id, audit_snapshot=dict(audit_snapshot))
            state["intents"][intent_id] = {
                "symbol": spec["symbol"], "client_order_id": client_id, "created_at": now_iso(),
                "source": source, "spec": serializable_spec,
                "applied_leverage": leverage_audit["applied_leverage"],
                "margin_type": leverage_audit["margin_type"],
            }
            recorded_intent_id = intent_id
            if original_entry:
                await original_v2_live.persist_required(state)
            else:
                persist_state(state)
            def mark_submission_started() -> None:
                nonlocal submission_started
                # Rezervasyon emirden ÖNCE SUBMITTED yazılır: çökme olursa satır durur, yeniden başlatmada Binance ile doğrulanır.
                try:
                    recorded = account_reservations.mark_submitted(reservation_token, client_id)
                except account_reservations.ReservationUnavailable as exc:
                    raise LiveExchangeError(str(exc), http_status=503, check_key="account_reservation") from exc
                if not recorded:
                    raise LiveExchangeError("Rezervasyon artık geçerli değil (süresi doldu); emir gönderilmedi.", http_status=409,
                                            check_key="account_reservation")
                submission_started = True

            if automatic_entry:
                if not original_entry:
                    ensure_live_auto_symbol_allowed(state, spec["symbol"])

                def before_auto_submit() -> None:
                    original_v2_live.require_fill_unlocked(state)
                    if original_entry:
                        if not original_v2_live.running(state) or not original_v2_live.available() or state.get("real_trading_locked"):
                            raise LiveExchangeError("Original V2 yeni giriş kilidi kapalı.", http_status=423)
                    else:
                        ensure_live_auto_symbol_allowed(state, spec["symbol"])
                    checks = directional_entry_gates(
                        symbol=spec["symbol"], direction=spec["direction"], snapshot=snapshot,
                        policy=entry_policy, active_plans=list(state.get("plans", {}).values()),
                        cycle_candidates=cycle_candidates, candidate_notional_usdt=spec["notional_usdt"],
                    )
                    failed = next((gate for gate in checks if not gate.passed), None)
                    if failed is not None:
                        observation.emit("candidate", symbol=spec["symbol"], first_reject=failed.key.upper(),
                                         actual_gates=[gate.as_dict() for gate in checks])
                        raise LiveExchangeError(f"Canlı yön risk kapısı: {failed.detail}", http_status=409)

                observation_stage = _order_mark(order_timer, "ENTRY_SUBMISSION")
                result = await submit_entry(
                    client,
                    spec,
                    client_id,
                    test_only=False,
                    before_submit=before_auto_submit,
                    on_submission_started=mark_submission_started,
                )
            else:
                if source == "MANUAL" and spec["order_type"] == "MARKET":
                    # Emir Binance'e gitmeden hemen önce: ekranda görülen fiyat hâlâ geçerli mi (gönderim öncesi hata temiz iptaldir).
                    observation_stage = _order_mark(order_timer, "PRICE_GUARD")
                    price_check = await manual_price_guard(client, spec["symbol"], spec["direction"], body.seen_price, body.max_slippage_pct)
                    record_live_entry_check(entry_checks, "price_moved", True,
                                            "Fiyat koruması yok (eski istemci)." if price_check is None else
                                            f"Fiyat sapması %{price_check['deviation_pct']} (izin %{price_check['max_slippage_pct']}).", symbol=symbol)
                observation_stage = _order_mark(order_timer, "ENTRY_SUBMISSION")
                result = await submit_entry(
                    client,
                    spec,
                    client_id,
                    test_only=False,
                    on_submission_started=mark_submission_started,
                )
            plan_id = uuid.uuid4().hex[:16]
            plan = {
                "id": plan_id, "intent_id": intent_id, "symbol": spec["symbol"], "direction": spec["direction"],
                "order_type": spec["order_type"], "entry_price": spec["entry_price"], "quantity": spec["quantity"],
                "requested_quantity": spec["quantity"],
                "initial_risk_usdt": serializable_spec["initial_risk_usdt"], "r_multiple": None,
                "liquidation_guard": serializable_spec["liquidation_guard"],
                "margin_usdt": spec["margin_usdt"], "notional_usdt": spec["notional_usdt"], "leverage": spec["leverage"],
                "applied_leverage": leverage_audit["applied_leverage"], "margin_type": leverage_audit["margin_type"],
                "stop_loss": spec["stop_loss"], "targets": spec["targets"], "step": decimal_text(spec["step"]),
                "min_qty": decimal_text(spec["min_qty"]), "entry_order_id": int(result.get("orderId") or 0) or None,
                "min_notional": serializable_spec["min_notional"], "entry_order_status": result.get("status"),
                "entry_client_order_id": client_id, "status": "DOLUM BEKLİYOR", "created_at": now_iso(),
                "source": source, "live": True, "protection_ids": [],
                "provenance_state": "PROVISIONAL", "protection_state": "UNKNOWN",
                **({"position_side": side} if side else {}),
                **({"no_stop": True, "opened_without_stop": True} if spec.get("no_stop") else {}),
                **({"no_targets": True} if spec.get("no_targets") else {}),
                "protection_cleanup_state": "IDLE", "protection_cleanup_pending_ids": [],
                "protection_cleanup_last_error": None, "protection_cleanup_attempted_at": None,
                "exchange_order_ids": [int(result.get("orderId"))] if result.get("orderId") else [],
            }
            if source == "MANUAL":
                # Seçilen hedef payları ve LIMIT süresi planla birlikte saklanır (koruma kurulumu bunları okur).
                plan.update({key: serializable_spec[key] for key in ("tp1_fraction", "tp2_fraction", "good_till_ms", "limit_expiry_minutes") if key in serializable_spec})
            if original_entry:
                plan.update({key: serializable_spec[key] for key in (
                    "initial_stop_loss", "initial_quantity", "original_risk_budget", "original_cost_bps",
                )})
                if "tp1_fraction" in serializable_spec:
                    plan["tp1_fraction"] = serializable_spec["tp1_fraction"]
                try:
                    # Yalnız kayıt: bellekteki sinyal verisinin küçük kopyası; hata olursa sessizce atlanır, emir akışı etkilenmez.
                    from . import original_v2_record
                    original_v2_record.attach_entry(
                        plan, strategy_result, spec, spread_bp=current_spread, snapshot=snapshot, policy=entry_policy,
                        config=state.get("original_v2_live"), recorded_at=plan["created_at"], order_result=result,
                    )
                except Exception:  # noqa: BLE001
                    pass
            reservation_plan = plan
            reservation_filled = str(result.get("status") or "").upper() == "FILLED"
            state["plans"] = {plan_id: plan, **state.get("plans", {})}
            add_event(state, "LIVE_ENTRY_RECOVERED" if result.get("recovered") else "LIVE_ENTRY", f"{spec['symbol']} {spec['direction']} {spec['order_type']} canlı emir gönderildi ({source}).", symbol=spec["symbol"], direction=spec["direction"], client_order_id=client_id)
            # Persist exchange acceptance before any later API call. If the process
            # stops now, reconciliation can recover the exact intent and protection.
            if original_entry:
                await persist_state_awaited(state)
            else:
                persist_state(state)
            observation.emit("candidate", symbol=symbol, accepted=True, intent_id=intent_id)
            observation.emit("trade", intent_id=intent_id, update={
                "plan_id": plan["id"], "expected_entry": spec["entry_price"],
                "initial_risk_usdt": plan.get("initial_risk_usdt"),
            })
            _order_mark(order_timer, "PROTECTION_INSTALL")
            if spec["order_type"] == "MARKET":
                await install_protection(client, state, plan)
            _order_mark(order_timer, "FINAL_SNAPSHOT")
            update_account_snapshot(state, await account_snapshot(account_client if side else client))
            persist_state(state)
            outcome, message = live_plan_execution_outcome(plan)
            return {"ok": True, "order": {"order_id": result.get("orderId"), "client_order_id": client_id, "status": result.get("status", plan["status"])}, "plan": plan, "risk_guard": guard, "execution_outcome": outcome, "message": message, "profit_guaranteed": False,
                    "fill": fill_report(spec["direction"], body.seen_price if source == "MANUAL" and spec["order_type"] == "MARKET" else None, close_fill_price(result) if spec["order_type"] == "MARKET" else None)}
        except (LiveExchangeError, BinanceDemoError) as exc:
            if not submission_started and recorded_intent_id:
                state["intents"].pop(recorded_intent_id, None)
                add_event(
                    state,
                    "LIVE_INTENT_CANCELLED_PRE_SUBMISSION",
                    "Binance emri gönderilmeden duran giriş niyeti temizlendi.",
                    symbol=normalize_symbol(body.symbol),
                    source=source,
                )
            if isinstance(exc, LiveRateLimitError) and not submission_started and account_rate_limit_active(state):
                persist_state(state)
                raise
            transient_pre_submit_read_failure = (
                isinstance(exc, LiveExchangeError)
                and exc.transient_read_failure
                and not exc.unknown_execution
                and not submission_started
            )
            safe_symbol_skip = (
                isinstance(exc, LiveExchangeError)
                and exc.check_key == "symbol_occupancy"
                and not submission_started
            ) or (
                isinstance(exc, MinimumTradeSizeError)
                and exc.symbol == normalize_symbol(body.symbol)
                and not submission_started
            )
            if original_entry and not transient_pre_submit_read_failure and not safe_symbol_skip and getattr(exc, "check_key", None) != "tradfi_agreement":
                original_v2_live.pause(state, sanitized_exception_message(exc))
            observation.emit("candidate", symbol=normalize_symbol(body.symbol), execution_reject=observation_stage)
            if isinstance(exc, LiveExchangeError) and exc.unknown_execution:
                lock_live_execution(
                    state,
                    "UNKNOWN_ORDER_STATE",
                    unknown=True,
                    symbol=body.symbol,
                    client_id=body.intent_id,
                )
            safe_message = sanitized_exception_message(exc)
            failed_check = getattr(exc, "check_key", None) or next(
                (item["check"] for item in entry_checks if not item["passed"]),
                None,
            )
            if not failed_check:
                failed_check = {
                    "SIGNED_ACCOUNT_ACCESS": "signed_account_access",
                    "ACCOUNT_MODE": "account_mode",
                    "ORIGINAL_ACCOUNT_AUTHORIZATION": "owner_entry_authorization",
                    "ENTRY_GATES": "risk",
                    "AVAILABLE_BALANCE": "available_collateral",
                    "SIZING": "minimum_quantity",
                    "PROTECTION_READINESS": "protection_readiness",
                    "ACCOUNT_RESERVATION": "account_reservation",
                "SYMBOL_OCCUPANCY": "symbol_occupancy",
                    "FRESH_CREDENTIALS": "fresh_live_credentials",
                    "FRESH_ACCOUNT_SNAPSHOT": "signed_account_access",
                    "FRESH_ORIGINAL_GATES": "owner_entry_authorization",
                    "ISOLATED_MARGIN": "isolated_margin",
                    "LEVERAGE": "leverage",
                    "LIQUIDATION_BUFFER": "liquidation_risk",
                    "ENTRY_SUBMISSION": "entry_submission",
                    "PRICE_GUARD": "price_moved",
                }.get(observation_stage, "live_entry")
            if not any(item["check"] == failed_check and not item["passed"] for item in entry_checks):
                record_live_entry_check(entry_checks, failed_check, False, safe_message, symbol=body.symbol)
            if not (isinstance(exc, LiveExchangeError) and exc.unknown_execution):
                add_event(
                    state,
                    "LIVE_ORDER_BLOCKED",
                    "Canlı emir risk veya hesap kapısında durduruldu; Binance emri gönderilmedi.",
                    reason=safe_message,
                    symbol=normalize_symbol(body.symbol),
                    source=source,
                    failed_check=failed_check,
                    checks=list(entry_checks),
                )
            state["last_order_error"] = {
                "message": safe_message[:240],
                "symbol": normalize_symbol(body.symbol),
                "created_at": now_iso(),
                "failed_check": failed_check,
                "checks": list(entry_checks),
            }
            persist_state(state)
            raise safe_exchange_error(exc) from exc
        except Exception as exc:
            if not submission_started and recorded_intent_id:
                state["intents"].pop(recorded_intent_id, None)
                add_event(
                    state,
                    "LIVE_INTENT_CANCELLED_PRE_SUBMISSION",
                    "Binance emri gönderilmeden duran giriş niyeti temizlendi.",
                    symbol=normalize_symbol(body.symbol),
                    source=source,
                )
            observation.emit("candidate", symbol=str(body.symbol), execution_reject=observation_stage,
                             execution_unknown=submission_started)
            safe_message = sanitized_exception_message(exc)
            failed_check = next(
                (item["check"] for item in entry_checks if not item["passed"]),
                None,
            ) or {
                "SIGNED_ACCOUNT_ACCESS": "signed_account_access",
                "ACCOUNT_MODE": "account_mode",
                "ORIGINAL_ACCOUNT_AUTHORIZATION": "owner_entry_authorization",
                "ENTRY_GATES": "risk",
                "AVAILABLE_BALANCE": "available_collateral",
                "SIZING": "minimum_quantity",
                "PROTECTION_READINESS": "protection_readiness",
                "ACCOUNT_RESERVATION": "account_reservation",
                "SYMBOL_OCCUPANCY": "symbol_occupancy",
                "FRESH_CREDENTIALS": "fresh_live_credentials",
                "FRESH_ACCOUNT_SNAPSHOT": "signed_account_access",
                "FRESH_ORIGINAL_GATES": "owner_entry_authorization",
                "ISOLATED_MARGIN": "isolated_margin",
                "LEVERAGE": "leverage",
                "LIQUIDATION_BUFFER": "liquidation_risk",
                "ENTRY_SUBMISSION": "entry_submission",
                "PRICE_GUARD": "price_moved",
            }.get(observation_stage, "live_entry")
            if not any(item["check"] == failed_check and not item["passed"] for item in entry_checks):
                record_live_entry_check(entry_checks, failed_check, False, safe_message, symbol=body.symbol)
            frame = traceback.extract_tb(exc.__traceback__)[-1] if exc.__traceback__ else None
            lock_live_execution(
                state,
                "LIVE_EXCEPTION_UNKNOWN" if submission_started else "LIVE_EXCEPTION",
                unknown=submission_started,
                symbol=body.symbol,
                client_id=body.intent_id,
            )
            state["last_order_error"] = {
                "message": safe_message,
                "symbol": str(body.symbol or "")[:32],
                "created_at": now_iso(),
                "failed_check": failed_check,
                "checks": list(entry_checks),
            }
            add_event(
                state,
                "LIVE_ORDER_EXCEPTION_DIAGNOSTIC",
                "Manuel canlı emir akışı beklenmeyen hata nedeniyle durduruldu; yeni emir gönderilmedi.",
                exception_type=type(exc).__name__,
                exception_message=safe_message,
                source=os.path.basename(frame.filename) if frame else os.path.basename(__file__),
                function=frame.name if frame else "execute_live_order",
                line=frame.lineno if frame else 0,
                submission_started=submission_started,
                failed_check=failed_check,
                checks=list(entry_checks),
            )
            persist_state(state)
            raise HTTPException(502, "Canlı emir akışı güvenli şekilde kilitlendi; manuel inceleme gerekli.") from exc
        finally:
            _finish_reservation(reservation_token, reservation_plan, reservation_filled)
            _order_timing_report(order_timer, normalize_symbol(body.symbol), state)


async def automatic_cycle(application: Any, credentials: tuple[str, str] | None = None) -> None:
    state = application.state.v25_execution
    if account_rate_limit_active(state):
        return
    from . import original_v2_live
    if transient_market_data_recovery_active(state):
        state["auto"]["last_skip_reason"] = "transient_market_data_recovery"
        state["auto"]["last_cycle_stage"] = "skipped"
        automation_telemetry(
            "AUTOMATION_SKIP reason=transient_market_data_recovery",
            reason="transient_market_data_recovery",
        )
        return
    if original_v2_live.running(state):
        await original_v2_live.cycle(application, credentials)
        return
    was_enabled = bool(state["auto"].get("enabled"))
    session_until = float(state["auto"].get("session_until") or 0)
    if not auto_session_active(state):
        reason = "session_expired" if was_enabled and session_until <= time.time() else "automation_inactive"
        state["auto"]["last_skip_reason"] = reason
        state["auto"]["last_cycle_stage"] = "skipped"
        automation_telemetry(f"AUTOMATION_SKIP reason={reason}", reason=reason)
        return
    allowed_symbols = live_auto_symbol_scope(state)
    if not allowed_symbols:
        record_auto_symbol_block(state, "allowed_symbols_empty")
        return
    if credentials is None:
        credentials = await auto_session_credentials(application, state)
    if not usable_live_credentials(credentials):
        state["auto"]["last_skip_reason"] = "no_credentials"
        state["auto"]["last_cycle_stage"] = "skipped"
        automation_telemetry("AUTOMATION_SKIP reason=no_credentials", reason="no_credentials")
        return
    consent = consent_status(state, credentials=credentials)
    if consent.get("grace_active"):
        if state["auto"].get("last_skip_reason") != "consent_reauthorization_required":
            add_event(state, "LIVE_CONSENT_REAUTH_REQUIRED", "24 saatlik canlı izin sona erdi; 15 dakika içinde yeniden onay gerekli. Açık pozisyon korunuyor.")
        state["auto"]["last_skip_reason"] = "consent_reauthorization_required"
        state["auto"]["last_cycle_stage"] = "skipped"
        state["auto"]["last_decision"] = "Yeniden onay bekleniyor; yeni Auto Trade girişleri durduruldu, açık pozisyon korunuyor."
        automation_telemetry("AUTOMATION_SKIP reason=consent_reauthorization_required", reason="consent_reauthorization_required")
        return
    if not readiness_for(application, state, credentials=credentials)["ready"]:
        state["auto"]["last_skip_reason"] = "not_ready"
        state["auto"]["last_cycle_stage"] = "skipped"
        automation_telemetry("AUTOMATION_SKIP reason=not_ready", reason="not_ready")
        state["auto"].update({
            "enabled": False,
            "session_until": 0.0,
            "last_decision": "Canlı yayın kapılarından biri kapandı; otomatik oturum kilitlendi.",
        })
        state["live_auto_trade"] = False
        state["real_trading_locked"] = True
        state["armed_until"] = 0.0
        state["auto_authorization"] = initial_state()["auto_authorization"]
        add_event(state, "LIVE_AUTO_FAIL_CLOSED", "Canlı yayın kapısı kapanınca otomatik yeni girişler durduruldu.")
        persist_state(state)
        return
    last_scan = _iso_epoch_ms(state["auto"].get("last_scan")) if state["auto"].get("last_scan") else 0
    if int(time.time() * 1000) - last_scan < int(state["policy"]["scan_seconds"]) * 1000:
        state["auto"]["last_skip_reason"] = "scan_throttled"
        state["auto"]["last_cycle_stage"] = "skipped"
        automation_telemetry("AUTOMATION_SKIP reason=scan_throttled", reason="scan_throttled")
        return
    if maintenance_blocks_automation(getattr(application.state, "maintenance", None)):
        record_maintenance_entry_skip(state)
        return
    state["auto"]["last_scan"] = now_iso()
    state["auto"]["busy"] = True
    observation_token = None
    try:
        client = client_for_with_credentials(application, credentials)
        snapshot = await account_snapshot(client, cached=True, source="strategy_scan")
        await refresh_account_daily_ledger(client, state)
        daily = live_daily_metrics(state)
        observation_token = observation.start_round(state["policy"], snapshot, daily, state.get("plans", {}))
        state["auto"]["last_skip_reason"] = None
        state["auto"]["last_cycle_stage"] = "scanning"
        candidates = await scan_market_candidates(client, snapshot, allowed_symbols=allowed_symbols)
        observation.emit("candidates", candidates=candidates)
        allowed_symbols = live_auto_symbol_scope(state)
        if not allowed_symbols:
            record_auto_symbol_block(state, "allowed_symbols_empty")
            return
        candidates = [candidate for candidate in candidates if candidate["symbol"] in allowed_symbols]
        observation.emit("scope", allowed_symbols=allowed_symbols)
        logger.info(
            "MULTI_SYMBOL_SCAN started eligible symbols: %s top 100 selected deep analysis candidates: %s",
            getattr(client, "last_scan_eligible_count", 0),
            len(candidates),
        )
        signals: list[dict[str, Any]] = []
        analyzed_symbols: list[str] = []
        rejected_risk_symbols: list[str] = []
        analysis_timeout_symbols: list[str] = []
        rejection_reason_counts = {
            "signal_wait_or_invalid": 0,
            "entry_ineligible": 0,
            "stop_distance": 0,
            "spread": 0,
        }
        rejection_reason_breakdown = {
            "signal_wait_or_invalid": {},
            "entry_ineligible": {},
            "stop_distance": {},
            "spread": {},
        }
        confidence_below_min_scores: list[dict[str, Any]] = []
        confidence_below_min_distribution = {
            "below_70": 0,
            "70-75": 0,
            "75-80": 0,
            "80-86": 0,
        }
        signal_thresholds = {
            "min_confidence": int(state["policy"]["min_confidence"]),
            "canonical_max_trap_score": 35,
            "entry_gate_max_trap_score": int(state["policy"]["max_trap_score"]),
            "min_breakout_quality": 50,
            "direction_score_margin": 10,
            "adx_score_min": 20,
            "rsi_long_range": [52, 72],
            "rsi_short_range": [28, 48],
            "volume_ratio_min": 1.05,
            "mtf_required_timeframes": ["1h", "4h"],
            "mtf_allow_either_timeframe": bool(state["policy"].get("mtf_allow_either_timeframe", False)),
            "mtf_minimum_closed_candles": 50,
            "short_mtf_alignment_max": 80,
            "primary_minimum_closed_candles": 220,
            "max_stop_distance_pct": float(state["policy"]["max_stop_distance_pct"]),
            "max_spread_bps": float(state["policy"]["max_spread_bps"]),
        }

        def count_rejection(category: str, reason: str) -> None:
            rejection_reason_counts[category] += 1
            reasons = rejection_reason_breakdown[category]
            reasons[reason] = int(reasons.get(reason, 0)) + 1

        state["auto"]["last_cycle_stage"] = "deep_analysis"
        for candidate in candidates:
            symbol = candidate["symbol"]
            try:
                candles, candle_id = await asyncio.wait_for(
                    live_candles(client, symbol, state["policy"]["interval"]),
                    timeout=ANALYSIS_TIMEOUT_SECONDS,
                )
            except asyncio.TimeoutError:
                observation.emit("candidate", symbol=symbol, first_reject="CANDLE_TIMEOUT")
                analysis_timeout_symbols.append(symbol)
                logger.warning("MULTI_SYMBOL_SCAN candidate timeout during candles: %s", symbol)
                continue
            except LiveExchangeError as exc:
                if not exc.timed_out:
                    raise
                observation.emit("candidate", symbol=symbol, first_reject="CANDLE_TIMEOUT")
                analysis_timeout_symbols.append(symbol)
                logger.warning("MULTI_SYMBOL_SCAN candidate exchange timeout during candles: %s", symbol)
                continue
            if len(candles) < 220:
                observation.emit("candidate", symbol=symbol, candles=candles, decision_time=candle_id // 1000,
                                 first_reject="INSUFFICIENT_PRIMARY_CANDLES")
                continue
            analyzed_symbols.append(symbol)
            try:
                canonical = await asyncio.wait_for(
                    canonical_live_decision(
                        application,
                        client,
                        symbol,
                        state["policy"]["interval"],
                        candles,
                        state["policy"],
                    ),
                    timeout=ANALYSIS_TIMEOUT_SECONDS,
                )
            except asyncio.TimeoutError:
                observation.emit("candidate", symbol=symbol, first_reject="ANALYSIS_TIMEOUT")
                analysis_timeout_symbols.append(symbol)
                logger.warning("MULTI_SYMBOL_SCAN candidate timeout during deep analysis: %s", symbol)
                continue
            except LiveExchangeError as exc:
                if not exc.timed_out:
                    raise
                observation.emit("candidate", symbol=symbol, first_reject="ANALYSIS_TIMEOUT")
                analysis_timeout_symbols.append(symbol)
                logger.warning("MULTI_SYMBOL_SCAN candidate exchange timeout during deep analysis: %s", symbol)
                continue
            signal = canonical.get("analysis") or {}
            mtf = canonical.get("mtf") if isinstance(canonical.get("mtf"), dict) else {}
            timeframe_rows = mtf.get("timeframes") if isinstance(mtf.get("timeframes"), dict) else {}
            raw_direction = str(signal.get("direction") or "BEKLE").upper()
            mtf_history = state.setdefault("mtf_decision_history", [])
            mtf_history.append({
                "timestamp": now_iso(),
                "timestamp_epoch": time.time(),
                "symbol": symbol,
                "confidence": float(signal.get("confidence") or 0),
                "entry_direction": raw_direction,
                "1h_direction": str((timeframe_rows.get("1h") or {}).get("direction") or "BEKLE"),
                "4h_direction": str((timeframe_rows.get("4h") or {}).get("direction") or "BEKLE"),
                "mtf_mismatch": bool(raw_direction in {"LONG", "SHORT"} and not mtf.get("higher_timeframe_confirmation", False)),
            })
            state["mtf_decision_history"] = prune_mtf_decision_history(mtf_history)
            intent_id = f"auto-{symbol}-{state['policy']['interval']}-{candle_id}"
            observation.emit("candidate", symbol=symbol, canonical=canonical, candles=candles,
                             decision_time=candle_id // 1000, intent_id=intent_id)
            if intent_id in state["intents"]:
                observation.emit("candidate", symbol=symbol, first_reject="DUPLICATE_INTENT")
                state["duplicate_blocks"] += 1
                continue
            if raw_direction not in {"LONG", "SHORT"}:
                signal_reason = "DIRECTION_SCORE_MARGIN_NOT_MET" if signal else str(canonical.get("reason") or "SIGNAL_WAIT")
                observation.emit("candidate", symbol=symbol, first_reject=signal_reason)
                count_rejection("signal_wait_or_invalid", signal_reason)
                continue
            if not canonical.get("entry_eligible"):
                detailed_reasons = []
                confidence = float(signal.get("confidence") or 0)
                trap_score = float((signal.get("radar") or {}).get("trap_score") or 0)
                breakout_quality = float((signal.get("radar") or {}).get("breakout_quality") or 0)
                if confidence < float(signal_thresholds["min_confidence"]):
                    detailed_reasons.append("CONFIDENCE_BELOW_MIN")
                if trap_score > float(signal_thresholds["canonical_max_trap_score"]):
                    detailed_reasons.append("TRAP_SCORE_ABOVE_MAX")
                if breakout_quality < float(signal_thresholds["min_breakout_quality"]):
                    detailed_reasons.append("BREAKOUT_QUALITY_BELOW_MIN")
                if mtf and not mtf.get("higher_timeframe_confirmation", True):
                    detailed_reasons.append("MTF_HIGHER_TIMEFRAME_MISMATCH")
                if mtf.get("blocked_by_short_filter"):
                    detailed_reasons.append("MTF_SHORT_ALIGNMENT_FILTER")
                if not detailed_reasons and isinstance(canonical.get("reasons"), list):
                    detailed_reasons = [str(reason) for reason in canonical["reasons"]]
                if not detailed_reasons:
                    detailed_reasons = [str(canonical.get("reason") or "ENTRY_INELIGIBLE")]
                if "CONFIDENCE_BELOW_MIN" in detailed_reasons:
                    confidence_below_min_scores.append({
                        "symbol": symbol,
                        "confidence": round(confidence, 4),
                        "threshold": float(signal_thresholds["min_confidence"]),
                    })
                    if confidence < 70:
                        confidence_bucket = "below_70"
                    elif confidence < 75:
                        confidence_bucket = "70-75"
                    elif confidence < 80:
                        confidence_bucket = "75-80"
                    else:
                        confidence_bucket = "80-86"
                    confidence_below_min_distribution[confidence_bucket] += 1
                    logger.info(
                        "CONFIDENCE_BELOW_MIN symbol=%s confidence=%.4f threshold=%.4f",
                        symbol,
                        confidence,
                        float(signal_thresholds["min_confidence"]),
                    )
                for reason in detailed_reasons:
                    count_rejection("entry_ineligible", str(reason))
                observation.emit("candidate", symbol=symbol, first_reject=detailed_reasons[0], actual_reasons=detailed_reasons)
                continue
            entry_price = float(signal.get("entry") or 0)
            stop_price = float(signal.get("stop_loss") or 0)
            stop_distance_pct = abs(entry_price - stop_price) / entry_price * 100 if entry_price > 0 and stop_price > 0 else float("inf")
            if stop_distance_pct > float(state["policy"]["max_stop_distance_pct"]):
                observation.emit("candidate", symbol=symbol, first_reject="STOP_DISTANCE_ABOVE_MAX")
                count_rejection("stop_distance", "STOP_DISTANCE_ABOVE_MAX")
                rejected_risk_symbols.append(f"{symbol}:%{stop_distance_pct:.2f}")
                continue
            signals.append({"candidate": candidate, "signal": signal, "intent_id": intent_id})
        signals.sort(key=lambda item: (float(item["candidate"].get("opportunity_score") or 0), int(item["signal"].get("confidence") or 0)), reverse=True)
        selected = signals[:3]
        selected_symbols = [item["candidate"]["symbol"] for item in selected]
        observation.emit("selected", symbols=selected_symbols)
        executed_symbols: list[str] = []
        cycle_candidates: list[dict[str, Any]] = []
        logger.info(
            "MULTI_SYMBOL_SCAN deep analysis completed: %s symbols: %s",
            len(analyzed_symbols),
            ",".join(analyzed_symbols) or "NONE",
        )
        state["auto"]["last_scan_stats"] = {
            "scanned_symbol_count": len(candidates),
            "eligible_symbols": getattr(client, "last_scan_eligible_count", 0),
            "candidate_symbols": [item["symbol"] for item in candidates],
            "candidate_count": len(signals),
            "rejection_reason_counts": rejection_reason_counts,
            "rejection_reason_breakdown": rejection_reason_breakdown,
            "confidence_below_min_scores": confidence_below_min_scores,
            "confidence_below_min_distribution": confidence_below_min_distribution,
            "signal_thresholds": signal_thresholds,
            "deep_analysis_candidates": len(candidates),
            "deep_analysis_symbols": analyzed_symbols,
            "signals_found": len(signals),
            "rejected_risk_symbols": rejected_risk_symbols,
            "analysis_timeout_symbols": analysis_timeout_symbols,
            "selected_symbols": selected_symbols,
            "selected_symbols_count": len(selected_symbols),
            "selected_candidates": selected_symbols,
            "positions_open": len(snapshot.get("positions", [])),
            "position_capacity": int(state["policy"]["max_positions"]),
        }
        state["auto"].setdefault("confidence_rejection_history", []).append({
            "cycle": int(state["auto"].get("cycles") or 0) + 1,
            "scan_at": state["auto"].get("last_scan"),
            "scores": confidence_below_min_scores,
            "distribution": confidence_below_min_distribution,
        })
        state["auto"]["confidence_rejection_history"] = state["auto"]["confidence_rejection_history"][-MAX_CONFIDENCE_REJECTION_HISTORY:]
        logger.info(
            "MULTI_SYMBOL_SCAN signals found: %s selected candidates: %s positions open: %s/%s",
            len(signals),
            ",".join(selected_symbols) or "NONE",
            len(snapshot.get("positions", [])),
            int(state["policy"]["max_positions"]),
        )
        for item in selected:
            candidate = item["candidate"]
            signal = item["signal"]
            symbol = candidate["symbol"]
            intent_id = item["intent_id"]
            allowed_symbols = live_auto_symbol_scope(state)
            if not allowed_symbols:
                record_auto_symbol_block(state, "allowed_symbols_empty")
                return
            if symbol not in allowed_symbols:
                observation.emit("candidate", symbol=symbol, first_reject="SYMBOL_NOT_ALLOWED")
                record_auto_symbol_block(state, "symbol_not_allowed", symbol)
                continue
            try:
                spread = await spread_bps(client, symbol)
            except LiveExchangeError as exc:
                observation.emit("candidate", symbol=symbol, first_reject="SPREAD_DATA_UNAVAILABLE")
                state["auto"]["last_decision"] = f"{symbol}: BEKLE · piyasa verisi reddedildi: {exc}"
                continue
            observation.emit("candidate", symbol=symbol, spread_bp=spread, snapshot=snapshot,
                             cycle_candidates=list(cycle_candidates))
            guard = evaluate_entry_gates(
                symbol=symbol, signal=signal, snapshot=snapshot, policy=state["policy"],
                daily=daily, spread_bps=spread, armed=True, allowed_symbols=allowed_symbols,
                active_plans=list(state.get("plans", {}).values()), cycle_candidates=cycle_candidates,
            )
            if any(not gate["passed"] and gate["key"] == "spread" for gate in guard.get("gates", [])):
                count_rejection("spread", "SPREAD_ABOVE_MAX")
            if not guard["passed"]:
                observation.emit("candidate", symbol=symbol, actual_gates=guard["gates"],
                                 first_reject=next(gate["key"].upper() for gate in guard["gates"] if not gate["passed"]))
                state["auto"]["last_decision"] = f"{symbol}: BEKLE · {guard['reason']}"
                for gate in guard.get("gates", []):
                    if not gate["passed"] and gate["key"] in {"same_direction_positions", "direction_exposure"}:
                        count_rejection("entry_ineligible", gate["key"].upper())
                        add_event(state, "LIVE_DIRECTIONAL_ENTRY_BLOCKED", gate["detail"], symbol=symbol, direction=signal["direction"], gate=gate["key"])
                continue
            try:
                risk = risk_sized_order(float(signal["entry"]), float(signal["stop_loss"]), state["policy"], atr=signal.get("atr"))
            except ValueError as exc:
                observation.emit("candidate", symbol=symbol, first_reject="STOP_RISK")
                state["auto"]["last_decision"] = f"{symbol}: BEKLE · risk hesabı reddedildi: {exc}"
                continue
            if risk["margin_usdt"] < 5:
                observation.emit("candidate", symbol=symbol, first_reject="MINIMUM_MARGIN")
                state["auto"]["last_decision"] = f"{symbol}: Binance minimum güvenli marjin eşiği altında; BEKLE."
                continue
            directional_checks = directional_entry_gates(
                symbol=symbol, direction=signal["direction"], snapshot=snapshot, policy=state["policy"],
                active_plans=list(state.get("plans", {}).values()), cycle_candidates=cycle_candidates,
                candidate_notional_usdt=risk["margin_usdt"] * risk["leverage"],
            )
            directional_failed = next((gate for gate in directional_checks if not gate.passed), None)
            if directional_failed is not None:
                observation.emit("candidate", symbol=symbol, first_reject=directional_failed.key.upper())
                state["auto"]["last_decision"] = f"{symbol}: BEKLE · {directional_failed.detail}"
                count_rejection("entry_ineligible", directional_failed.key.upper())
                add_event(state, "LIVE_DIRECTIONAL_ENTRY_BLOCKED", directional_failed.detail, symbol=symbol, direction=signal["direction"], gate=directional_failed.key)
                continue
            body = LiveOrderRequest(
                symbol=symbol, direction=signal["direction"], order_type="MARKET",
                margin_usdt=risk["margin_usdt"], leverage=risk["leverage"], stop_loss=signal["stop_loss"],
                tp1=signal["tp1"], tp2=signal["tp2"], tp3=signal["tp3"], intent_id=intent_id,
                atr=signal.get("atr"),
            )
            try:
                result = await execute_live_order(application, body, source="V25_AUTO", credentials=credentials, cycle_candidates=list(cycle_candidates))
            except LiveExchangeError as exc:
                observation.emit("candidate", symbol=symbol, execution_reject="EXECUTION_REJECTED")
                state["auto"]["last_decision"] = f"{symbol}: BEKLE · emir risk kontrolünden geçmedi: {exc}"
                continue
            except HTTPException as exc:
                observation.emit("candidate", symbol=symbol, execution_reject="EXECUTION_REJECTED")
                if is_maintenance_rejection(exc):
                    # Maintenance switched on mid-cycle: stop trying further candidates this
                    # round and record an expected skip instead of the AUTO_EXCEPTION lock.
                    record_maintenance_entry_skip(state)
                    return
                if exc.status_code == 409 and str(exc.detail).startswith("Canlı yön risk kapısı:"):
                    state["auto"]["last_decision"] = f"{symbol}: BEKLE · {exc.detail}"
                    count_rejection("entry_ineligible", "DIRECTIONAL_LIMIT")
                    continue
                if exc.status_code not in {422, 423} or exc.detail != state["auto"].get("last_error") or state["auto"].get("last_skip_reason") not in {"allowed_symbols_empty", "symbol_not_allowed"}:
                    raise
                if state["auto"]["last_skip_reason"] == "allowed_symbols_empty":
                    return
                continue
            plan = result.get("plan", {}) if isinstance(result, dict) else {}
            observation.emit("candidate", symbol=symbol, accepted=True)
            observation.emit("trade", intent_id=intent_id, update={
                "plan_id": plan.get("id"), "expected_entry": plan.get("entry_price"),
                "initial_risk_usdt": plan.get("initial_risk_usdt"),
            })
            actual_quantity = float(plan.get("quantity") or 0)
            actual_entry = float(plan.get("entry_price") or 0)
            cycle_candidates.append({
                "symbol": symbol, "direction": signal["direction"],
                "entry_price": actual_entry or float(signal["entry"]),
                "notional_usdt": actual_quantity * actual_entry if actual_quantity > 0 and actual_entry > 0 else body.margin_usdt * body.leverage,
            })
            executed_symbols.append(symbol)
            _outcome, message = live_plan_execution_outcome(plan)
            state["auto"]["last_decision"] = message
            snapshot = await account_snapshot(client)
            if len(snapshot.get("positions", [])) >= int(state["policy"]["max_positions"]):
                break
        state["auto"]["last_scan_stats"]["executed_symbols"] = executed_symbols
        state["auto"]["last_scan_stats"]["executed_symbols_count"] = len(executed_symbols)
        state["auto"]["last_cycle_stage"] = "completed"
        state["auto"]["cycles"] += 1
    except LiveRateLimitError:
        raise
    except Exception as exc:
        state["auto"]["last_skip_reason"] = "reconcile_failed"
        state["auto"]["last_cycle_stage"] = "error"
        state["auto"].update({"last_error": str(exc)[:240], "last_decision": "Canlı otomasyon turu güvenli biçimde durduruldu."})
        lock_live_execution(state, "AUTO_EXCEPTION")
        schedule_log_event(application, build_error_event(source="backend", service="trading_engine", kind="StrategyException", code="STRATEGY_EXCEPTION", severity="CRITICAL", message=str(exc), context={"stage": state["auto"].get("last_cycle_stage"), "bot": "V25"}))
        add_event(state, "AUTO_ERROR", "Canlı otomasyon turu hata nedeniyle yeni emir göndermedi.")
    finally:
        observation.finish_round(observation_token, state["auto"].get("last_skip_reason"))
        state["auto"]["busy"] = False
        persist_state(state)


def _reconcile_protected(state: dict[str, Any]) -> bool:
    return bool((state.get("snapshot") or {}).get("positions")) or any(live_plan_is_active(plan) for plan in state.get("plans", {}).values() if isinstance(plan, dict))


# Kilit dışında çekilen hesap görüntüsü, kilit alındığında bu süreden eskiyse kullanılmaz (kilit beklenirken
# başka bir işlem pozisyonu değiştirmiş olabilir); reconcile kendi taze görüntüsünü çeker.
PREFETCH_MAX_AGE_SECONDS = 1.0
LOCK_HOLD_WARN_SECONDS = 0.5


async def sync_ticket_orders(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any]) -> None:
    """İşleme özel Stop/Hedefleri borsayla eşitler; hatası ana koruma akışını durdurmaz."""
    if not plan.get("ticket_orders"):
        return
    try:
        for message in await ticket_protection.run(plan_client(client, plan), plan, closed=not live_plan_is_active(plan)):
            add_event(state, "MANUAL_TICKET_PROTECTION", message, symbol=plan.get("symbol"), plan_id=plan.get("id"))
    except Exception as exc:  # noqa: BLE001 - sonraki turda yeniden denenir
        logger.warning("TICKET_PROTECTION_DEFERRED symbol=%s error=%s", plan.get("symbol"), type(exc).__name__)


async def sweep_ticket_orders(client: BinanceLiveClient, state: dict[str, Any], symbol: str) -> None:
    """Kapatmadan hemen sonra: kalan işlem emirleri yeni girişi engellemesin, sonraki pozisyonu kapatmasın."""
    for plan in list(state.get("plans", {}).values()):
        if isinstance(plan, dict) and str(plan.get("symbol") or "").upper() == str(symbol or "").upper():
            await sync_ticket_orders(client, state, plan)


async def reconcile_ticket_orders(client: BinanceLiveClient, state: dict[str, Any], positions: dict[str, Any],
                                  hedged: dict[tuple[str, str], Any], open_algos: list[dict[str, Any]]) -> None:
    open_ids = {int(row.get("algo_id") or 0) for row in open_algos if isinstance(row, dict)}
    recorded: set[int] = set()
    for plan in list(state.get("plans", {}).values()):
        if not isinstance(plan, dict) or not plan.get("ticket_orders"):
            continue
        side = hedge_side(plan)
        position = hedged.get((plan.get("symbol"), side)) if side else positions.get(plan.get("symbol"))
        quantity = None
        if live_plan_is_active(plan) and position is not None and position.get("direction") == plan.get("direction"):
            quantity = Decimal(str(position.get("quantity")))
        if ticket_protection.needs_sync(plan, open_ids, quantity):
            await sync_ticket_orders(client, state, plan)
        recorded.update(int(order["algo_id"]) for entry in (plan.get("ticket_orders") or {}).values() for order in entry.values())
    # Kaydı olmayan işlem emri (yeniden başlatma, yarım kalan istek): iptal edilir; ana Stop'a dokunulmaz.
    for row in open_algos:
        if isinstance(row, dict) and ticket_protection.is_ticket_order(row) and int(row.get("algo_id") or 0) not in recorded:
            try:
                await client.signed("DELETE", "/fapi/v1/algoOrder", {"symbol": row.get("symbol"), "algoId": row.get("algo_id")})
            except LiveExchangeError:
                pass  # zaten yok ya da sonraki turda yeniden denenir


async def reconcile_with_prefetch(application: Any, credentials: tuple[str, str] | None = None) -> None:
    """Periyodik koruma uzlaştırması: yavaş Binance hesap sorgusu state kilidinin DIŞINDA yapılır.

    Eskiden sorgu kilit altındaydı; kapatma/iptal/giriş istekleri her 10 sn'de bir sorgunun bitmesini bekliyordu.
    Karar mantığı (reconcile) değişmedi: aynı snapshot'la, aynı kilit altında çalışır. Ön sorgu hata verirse ya da
    bayatlarsa reconcile eskisi gibi kendi sorgusunu yapar ve hatayı aynı şekilde işler.
    """
    state = application.state.v25_execution
    prefetched: dict[str, Any] | None = None
    fetched_at = 0.0
    try:
        prefetch_client = client_for_with_credentials(application, credentials)
        prefetched = await account_snapshot(prefetch_client, cached=not _reconcile_protected(state), source="protection_prefetch")
        fetched_at = time.monotonic()
    except asyncio.CancelledError:
        raise
    except Exception:
        prefetched = None
    async with state["lock"]:
        acquired = time.monotonic()
        usable = prefetched if prefetched is not None and acquired - fetched_at <= PREFETCH_MAX_AGE_SECONDS else None
        try:
            await reconcile(application, credentials=credentials, snapshot=usable)
        finally:
            held = time.monotonic() - acquired
            if held > LOCK_HOLD_WARN_SECONDS:
                logger.warning("LIVE_RECONCILE_LOCK_HOLD held_ms=%s prefetched=%s", round(held * 1000), usable is not None)


async def reconcile(application: Any, credentials: tuple[str, str] | None = None, snapshot: dict[str, Any] | None = None) -> None:
    state = application.state.v25_execution
    client = client_for_with_credentials(application, credentials)
    protected = _reconcile_protected(state)
    try:
        if snapshot is None:
            snapshot = await account_snapshot(client, cached=not protected, source="protection_reconciliation")
    except LiveRateLimitError as exc:
        state["connection"].update({"last_checked": now_iso(), "last_error": str(exc)[:240]})
        state["auto"].update({"last_skip_reason": "rate_limited", "last_error": str(exc)[:240]})
        persist_state(state)
        raise
    update_account_snapshot(state, snapshot)
    state["recovery_ready"] = True
    state["recovery_error"] = None
    state["connected"] = True
    state["connection"].update({"last_checked": now_iso(), "last_error": None, "clock_offset_ms": client.time_offset_ms})
    rows = snapshot.get("positions", [])
    positions = {item["symbol"]: item for item in rows}
    hedged = {(item["symbol"], hedge_side(item)): item for item in rows if hedge_side(item)}
    open_algos = snapshot.get("open_algo_orders", [])
    # Kapanış hedefi, aşağıdaki plan/koruma işlemlerinden önce de bakılır: oradaki bir hata ya da bekleme hedefi geciktirmesin.
    await run_manual_close_targets(client, state, positions)
    recovered_count = await recover_orphan_plans(client, state, positions)
    if recovered_count and state.get("reconciliation_required"):
        state["execution_state"] = "LOCKED"
        state["reconciliation_required"] = False
        state["emergency"].update({"active": False, "reason": "UNKNOWN_ORDER_RECONCILED"})
        add_event(state, "UNKNOWN_ORDER_RECONCILED", "Belirsiz canlı emir exact kimlik ve parametrelerle uzlaştırıldı; yeniden arm gerekiyor.", recovery_state="LOCKED")
    retry_now = time.time()
    retry_plans: list[tuple[str, dict[str, Any], int]] = []
    for plan_id, plan in state.get("plans", {}).items():
        if not isinstance(plan, dict) or plan.get("source") != "external_adoption":
            continue
        if plan.get("persistence_status") != "UNKNOWN" or plan.get("status") in {"KAPANDI", "İPTAL"}:
            continue
        if plan.get("persistence_retry_exhausted"):
            continue
        next_retry_at = plan.get("persistence_next_retry_at")
        if next_retry_at is None:
            plan["persistence_next_retry_at"] = retry_now + ADOPTION_PERSISTENCE_RETRY_BACKOFF_SECONDS[0]
            continue
        if float(next_retry_at) > retry_now:
            continue
        attempt = int(plan.get("persistence_retry_count") or 0) + 1
        plan.update({
            "persistence_retry_count": attempt,
            "persistence_next_retry_at": None,
            "persistence_status": "PERSISTED",
        })
        retry_plans.append((str(plan_id), plan, attempt))
        add_event(
            state,
            ADOPTION_PERSISTENCE_RETRY_STARTED,
            "UNKNOWN adoption persistence retry başlatıldı.",
            plan_id=str(plan_id),
            symbol=str(plan.get("symbol") or ""),
            retry_attempt=attempt,
        )
    if retry_plans:
        persistence_result: PersistenceWriteResult | None = None
        persistence_error: str | None = None
        try:
            # wait_for cancellation propagates into asyncpg's pool.fetchrow().
            # asyncpg releases the pool connection when that acquire context unwinds.
            persistence_result = await asyncio.wait_for(
                persist_state_awaited(state),
                timeout=ADOPTION_PERSISTENCE_RETRY_TIMEOUT_SECONDS,
            )
        except asyncio.TimeoutError:
            persistence_error = f"persistence timeout after {ADOPTION_PERSISTENCE_RETRY_TIMEOUT_SECONDS}s"
        except Exception as exc:
            persistence_error = sanitized_exception_message(exc)
        if persistence_error is None and persistence_result in {"INSERTED", "UPDATED"}:
            for plan_id, plan, attempt in retry_plans:
                plan.update({
                    "persistence_status": "PERSISTED",
                    "persistence_next_retry_at": None,
                    "persistence_last_error": None,
                    "persistence_retry_exhausted": False,
                })
                add_event(
                    state,
                    ADOPTION_PERSISTENCE_RETRY_SUCCEEDED,
                    "UNKNOWN adoption persistence retry başarıyla tamamlandı.",
                    plan_id=plan_id,
                    symbol=str(plan.get("symbol") or ""),
                    retry_attempt=attempt,
                    persistence_result=persistence_result,
                )
            if not any(
                isinstance(plan, dict) and plan.get("persistence_status") == "UNKNOWN"
                for plan in state.get("plans", {}).values()
            ):
                state["reconciliation_required"] = False
        else:
            failure_message = persistence_error or f"persistence write returned {persistence_result}"
            for plan_id, plan, attempt in retry_plans:
                plan.update({
                    "persistence_status": "UNKNOWN",
                    "persistence_last_error": failure_message,
                })
                if attempt >= len(ADOPTION_PERSISTENCE_RETRY_BACKOFF_SECONDS):
                    plan.update({
                        "persistence_retry_exhausted": True,
                        "persistence_next_retry_at": None,
                    })
                    add_event(
                        state,
                        ADOPTION_PERSISTENCE_RETRY_EXHAUSTED,
                        "UNKNOWN adoption persistence retry limiti doldu; manuel müdahale gerekiyor.",
                        plan_id=plan_id,
                        symbol=str(plan.get("symbol") or ""),
                        retry_attempt=attempt,
                    )
                else:
                    plan.update({
                        "persistence_retry_exhausted": False,
                        "persistence_next_retry_at": retry_now + ADOPTION_PERSISTENCE_RETRY_BACKOFF_SECONDS[attempt],
                    })
                add_event(
                    state,
                    ADOPTION_PERSISTENCE_RETRY_FAILED,
                    "UNKNOWN adoption persistence retry başarısız oldu.",
                    plan_id=plan_id,
                    symbol=str(plan.get("symbol") or ""),
                    retry_attempt=attempt,
                    error=failure_message,
                )
            state["reconciliation_required"] = True
    await cleanup_orphan_protection_orders(client, state, positions, open_algos)
    if snapshot.get("open_algo_orders_available") is True:
        await reconcile_ticket_orders(client, state, positions, hedged, open_algos)
    for plan in state.get("plans", {}).values():
        if plan.get("status") in {"KAPANDI", "İPTAL"}:
            continue
        symbol = plan.get("symbol")
        # Hedge planı yalnız kendi tarafının pozisyonunu ve emirlerini görür; tek yön planında hiçbir şey değişmez.
        side = hedge_side(plan)
        own = plan_client(client, plan)
        own_algos = algos_for_plan(open_algos, plan)
        position = hedged.get((symbol, side)) if side else positions.get(symbol)
        if retire_superseded_plan(state, plan, position):
            continue
        if retire_orphan_broken_plan(state, plan, position):
            continue
        if not live_plan_can_mutate(plan) and position is not None and confirm_live_plan_provenance(plan, position):
            add_event(
                state,
                "LIVE_PLAN_PROVENANCE_CONFIRMED",
                f"{symbol} canlı pozisyonu giriş emri ve miktarıyla doğrulandı; koruma yönetimi etkin.",
                symbol=str(symbol),
                plan_id=plan.get("id"),
            )
        # Henüz dolmamış (borsada bekleyen) kendi LIMIT girişimiz: pozisyon olmaması normaldir, sahiplik pozisyon oluşunca
        # doğrulanır. Bu plan kilit sebebi sayılmaz; aşağıdaki "pozisyon yok" yolu emrin durumunu borsadan okur.
        awaiting_own_entry = (
            position is None
            and plan.get("status") == "DOLUM BEKLİYOR"
            and plan.get("provenance_state") == "PROVISIONAL"
            and plan.get("mutation_policy") != "READ_ONLY_EXTERNAL"
            and bool(plan.get("entry_client_order_id"))
        )
        if not live_plan_can_mutate(plan) and not awaiting_own_entry:
            state["reconciliation_required"] = True
            lock_live_execution(state, "LIVE_PLAN_PROVENANCE_UNKNOWN", unknown=True, symbol=str(plan.get("symbol") or ""))
            add_event(
                state,
                "OWNERSHIP_UNCERTAIN",
                f"{symbol} canlı plan sahipliği doğrulanamadı; koruma yönetimi kilitlendi.",
                symbol=str(symbol or ""),
                plan_id=plan.get("id"),
                failures=provenance_failure_details(plan, position),
                reconciliation_required=True,
            )
            continue
        if position is None:
            if plan.get("entry_remainder_pending"):
                try:
                    await settle_live_entry_remainder(own, state, plan)
                    late_position = await live_plan_position(own, symbol)
                    if late_position is not None:
                        if not confirm_live_plan_provenance(plan, late_position):
                            plan["provenance_state"] = "BROKEN"
                            plan["protection_state"] = "UNKNOWN"
                            raise LiveExchangeError("Geç dolum pozisyon sahipliği doğrulanamadı.", unknown_execution=True)
                        await install_protection(own, state, plan, existing_algos=own_algos)
                        continue
                    plan["entry_remainder_pending"] = False
                except LiveExchangeError as exc:
                    record_entry_remainder_uncertain(state, plan, exc)
                    raise
            if plan.get("status") == "DOLUM BEKLİYOR":
                entry = await find_order(own, symbol, str(plan.get("entry_client_order_id") or ""))
                entry_status = str((entry or {}).get("status") or "")
                if entry_status in {"CANCELED", "EXPIRED", "REJECTED", "EXPIRED_IN_MATCH"}:
                    plan.update({"status": "İPTAL", "closed_at": now_iso()})
                    add_event(state, "LIVE_ENTRY_CANCELLED", f"{symbol} giriş emri {entry_status}; pozisyon oluşmadı.", symbol=symbol, plan_id=plan.get("id"))
                elif entry_status not in {"FILLED"}:
                    continue
            cancelled = await cancel_owned_algos_for_symbol(own, own_algos, plan)
            if cancelled:
                add_event(
                    state,
                    "PROTECTION_CLEANUP",
                    f"{symbol} kapandı; {cancelled} artık V25 Stop/TP emri temizlendi.",
                    symbol=symbol,
                    plan_id=plan.get("id"),
                )
            cleanup_state = str(plan.get("protection_cleanup_state") or "UNKNOWN")
            if cleanup_state == "CLEAN":
                await settle_closed_plan(own, state, plan)
            else:
                plan["settle_deferred_reason"] = f"protection_cleanup_{cleanup_state.lower()}"
                if cleanup_state == "UNKNOWN":
                    lock_live_execution(state, reason=f"protection cleanup unknown for {plan['symbol']}", unknown=True)
            continue
        if snapshot.get("open_algo_orders_available") is not True:
            plan["protection_state"] = "UNKNOWN"
            state["reconciliation_required"] = True
            lock_live_execution(state, "PROTECTION_SNAPSHOT_UNKNOWN", unknown=True, symbol=str(symbol))
            continue
        reconcile_monitoring_targets(state, plan, own_algos)
        from . import original_v2_live
        if original_v2_live.plan_is_original(plan):
            if not entry_remainder_needs_settlement(plan):
                await original_v2_live.audit_fill(state, plan, position)
            await original_v2_live.verify_targets(own, state, plan, own_algos)
        protection_state, _matched_stops, protection_reason = classify_plan_protection(plan, own_algos)
        plan["protection_state"] = protection_state
        plan["protection_status"] = protection_state
        plan["protection_match_confidence"] = "EXACT" if protection_reason == "EXACT_IDENTITY" else "LOW" if protection_state == "UNKNOWN" else "NONE"
        plan["protection_match_reason"] = protection_reason
        if protection_state == "UNKNOWN":
            record_protection_ownership_uncertain(state, plan, protection_reason)
            continue
        if protection_state == "MISSING":
            if not live_plan_can_mutate(plan):
                plan["protection_state"] = "UNKNOWN"
                plan["protection_status"] = "UNKNOWN"
                state["reconciliation_required"] = True
                lock_live_execution(state, "PROTECTION_PROVENANCE_UNKNOWN", unknown=True, symbol=str(symbol))
                continue
            state["protection_repairs"] += 1
            add_event(state, "PROTECTION_REPAIR", f"{symbol} Stop eksik; koruma yeniden kuruluyor.", symbol=symbol)
            await install_protection(own, state, plan)
        elif protection_state == "MATCHED" and entry_remainder_needs_settlement(plan):
            await install_protection(own, state, plan, existing_algos=own_algos)
        elif protection_state == "MATCHED" and plan.get("status") == "DOLUM BEKLİYOR":
            plan["status"] = "KORUMA AKTİF"
        if protection_state == "MATCHED" and plan.get("source") == "MANUAL" and not original_v2_live.plan_is_original(plan):
            try:
                await manual_breakeven_after_tp1(own, state, plan, position, own_algos)
            except LiveExchangeError as exc:
                logger.warning("MANUAL_BREAKEVEN_DEFERRED symbol=%s reason=%s", symbol, sanitized_exception_message(exc))
            try:
                await manual_trailing_step(own, state, plan, position)
            except Exception as exc:  # noqa: BLE001 - iz süren hata ana koruma döngüsünü asla durdurmaz
                logger.warning("MANUAL_TRAIL_DEFERRED symbol=%s error=%s", symbol, type(exc).__name__)
    await run_manual_close_targets(client, state, positions)
    try:
        # Akıllı Kâr Koruma: yalnız Original V2 Live planları; hata ana korumayı asla durdurmaz.
        from . import original_profit_guard, original_v2_live as _original_live
        await original_profit_guard.tick(application, client, state, snapshot,
                                         _original_live.guard_kline_fetch(application, client))
    except Exception as exc:
        logger.warning("SMART_GUARD_HOOK_FAILED error=%s", type(exc).__name__)
    try:
        # Pozisyon kartı: coinin güncel güven puanı (yalnız okuma; emir yok, Akıllı Kâr Koruma'dan bağımsız).
        from . import position_live_score, original_v2_live as _score_live
        if await position_live_score.tick(state, snapshot, client, _score_live.guard_kline_fetch(application, client)):
            persist_state(state)
    except Exception as exc:  # noqa: BLE001
        logger.warning("LIVE_SCORE_HOOK_FAILED error=%s", type(exc).__name__)
    try:
        # Akıllı çıkış GÖLGE MODU: yalnız kayıt; emir göndermez, bayrak kapalıyken hiçbir şey yapmaz.
        from . import original_exit_shadow
        await original_exit_shadow.tick(state, snapshot, client)
    except Exception as exc:  # noqa: BLE001
        logger.warning("EXIT_SHADOW_HOOK_FAILED error=%s", type(exc).__name__)
    try:
        # Giriş kalitesi gözlemi: yalnız ölçüm; ayrı try/except, Smart Guard'dan sonra, hata akışı etkilemez.
        from . import original_v2_record as _observation
        _observation.observe_positions(state, snapshot)
    except Exception:  # noqa: BLE001
        pass
    clear_clean_reconciliation_state(state, snapshot)
    from . import original_v2_live
    original_v2_live.resume_after_transient_pause(state, snapshot)
    clear_resolved_credential_diagnostic(state)
    persist_state(state)


def record_execution_loop_failure(application: Any, exc: Exception, reconciliation_stage: str) -> None:
    automation_telemetry("AUTOMATION_SKIP reason=reconcile_failed", reason="reconcile_failed")
    state = application.state.v25_execution
    from . import original_v2_live
    if original_v2_live.running(state):
        original_v2_live.pause(state, sanitized_exception_message(exc))
    safe_message = sanitized_exception_message(exc)
    logger.error("LIVE execution failure stage=%s type=%s error=%s", reconciliation_stage, type(exc).__name__, safe_message)
    state["connected"] = False
    state["connection"].update({"last_checked": now_iso(), "last_error": safe_message})
    state["connection"]["retry_count"] = int(state["connection"].get("retry_count") or 0) + 1
    exchange_failure = exc if isinstance(exc, LiveExchangeError) else exc.__cause__
    credential_precondition_failure = bool(
        reconciliation_stage == "automatic_cycle"
        and isinstance(exchange_failure, LiveExchangeError)
        and exchange_failure.http_status == 412
        and not exchange_failure.unknown_execution
        and "Canlı API bağlantısı aktif değil." in str(exchange_failure)
    )
    if credential_precondition_failure:
        lock_live_execution(state, "LIVE_CREDENTIALS_UNAVAILABLE", unknown=False)
    elif (isinstance(exchange_failure, LiveExchangeError) and exchange_failure.unknown_execution) or unresolved_execution_evidence(state):
        lock_live_execution(state, "RECONCILIATION_FAILURE", unknown=True)
    else:
        lock_reconciliation_failure(state)
    frame = traceback.extract_tb(exc.__traceback__)[-1] if exc.__traceback__ else None
    add_event(
        state, "RECONCILIATION_FAILURE_DIAGNOSTIC", "Reconciliation failure diagnostic metadata recorded.",
        exception_type=type(exc).__name__, exception_message=safe_message,
        source=os.path.basename(frame.filename) if frame else os.path.basename(__file__),
        function=frame.name if frame else "execution_loop", line=frame.lineno if frame else 0,
        reconciliation_stage=reconciliation_stage,
        request_method=getattr(exc, "request_method", None),
        request_path=getattr(exc, "request_path", None),
        timed_out=bool(getattr(exc, "timed_out", False)),
        transient_read_failure=bool(getattr(exc, "transient_read_failure", False)),
    )
    persist_state(state)


async def execution_loop(application: Any) -> None:
    backoff = 5
    while True:
        reconciliation_stage = "credential_resolution"
        try:
            state = application.state.v25_execution
            from . import original_v2_live
            original_v2_live.check_session_time(state)
            try:
                check_consent_expiry(state)
            except Exception:
                logger.warning("CONSENT_EXPIRY_CHECK_FAILED")
            wait_seconds = account_rate_limit_wait_seconds(state)
            if wait_seconds > 0:
                await background_authorization_active(application, state)
                is_armed(state)
                persist_state(state)
                await asyncio.sleep(min(5.0, wait_seconds))
                continue
            recovery_loaded = application.state.v25_execution.get("recovery_loaded", not bool(os.getenv("DATABASE_URL", "").strip()))
            database_unavailable = bool(os.getenv("DATABASE_URL", "").strip()) and getattr(application.state, "db_pool", None) is None
            if not recovery_loaded or database_unavailable:
                from . import original_v2_live
                if original_v2_live.running(application.state.v25_execution):
                    original_v2_live.pause(application.state.v25_execution, "LIVE kalıcı durum deposu kullanılamıyor")
                application.state.v25_execution["auto"]["last_skip_reason"] = "recovery_unavailable"
                automation_telemetry("AUTOMATION_SKIP reason=recovery_unavailable", reason="recovery_unavailable")
                logger.warning(
                    "LIVE automation skipped: recovery_unavailable recovery_loaded=%s database_unavailable=%s recovery_error=%s",
                    recovery_loaded,
                    database_unavailable,
                    str(application.state.v25_execution.get("recovery_error") or "")[:160],
                )
                await asyncio.sleep(5)
                continue
            automation_telemetry("AUTOMATION_LOOP running", reason="loop_running")
            credentials = await auto_session_credentials(application, application.state.v25_execution)
            if state.get("credential_resolution_reason") == "monitoring_authorization_pending":
                state["auto"]["last_skip_reason"] = "monitoring_authorization_pending"
                await asyncio.sleep(5)
                continue
            if not usable_live_credentials(credentials) and state.get("credential_resolution_retryable", True):
                credentials = await auto_session_credentials(
                    application,
                    application.state.v25_execution,
                    force_refresh=True,
                )
                refresh_succeeded = usable_live_credentials(credentials)
                refresh_event = "CREDENTIAL_REFRESH_RETRY_SUCCEEDED" if refresh_succeeded else "CREDENTIAL_REFRESH_RETRY_FAILED"
                add_event(
                    application.state.v25_execution,
                    refresh_event,
                    "İlk credential çözümlemesi boş döndü; tek zorunlu yenileme denemesi tamamlandı.",
                )
                automation_telemetry(refresh_event, reason=refresh_event)
            if not usable_live_credentials(credentials):
                state = application.state.v25_execution
                reason = state.get("credential_resolution_reason") or "OWNER kasasındaki LIVE anahtarı çözümlenemedi."
                if state.get("last_credential_resolution_failure") != reason:
                    add_event(state, "LIVE_CREDENTIALS_UNAVAILABLE", reason)
                    state["last_credential_resolution_failure"] = reason
                from . import original_v2_live
                if original_v2_live.running(state):
                    original_v2_live.pause(state, "Original V2 LIVE credential bağlantısı kesildi")
                if state["auto"].get("enabled") and consent_grace_expired(state):
                    state["auto"].update({"enabled": False, "session_until": 0.0, "last_skip_reason": "consent_expired", "last_cycle_stage": "skipped", "last_decision": "24 saatlik canlı izin sona erdi; yeni girişler durduruldu."})
                    state["live_auto_trade"] = False
                    state["real_trading_locked"] = True
                    state["armed_until"] = 0.0
                    add_event(state, "LIVE_CONSENT_GRACE_EXPIRED", "15 dakikalık yeniden onay süresi doldu; Auto Trade kapatıldı, açık pozisyon korunuyor.")
                    persist_state(state)
                    await asyncio.sleep(5)
                    continue
                monitoring_stale_since = state.get("monitoring_credentials_stale_since")
                now_epoch = time.time()
                if monitoring_stale_since is None:
                    state["monitoring_credentials_stale_since"] = now_epoch
                elif state.get("connected") and now_epoch - float(monitoring_stale_since) > MONITORING_CREDENTIALS_STALE_SECONDS:
                    state["connected"] = False
                    state["connection"].update({
                        "last_checked": now_iso(),
                        "last_error": "Canlı hesap izleme oturum yetkisi süresi doldu; hesabı yeniden bağlayın.",
                    })
                    add_event(state, "LIVE_MONITORING_CREDENTIALS_STALE", "Canlı hesap izleme oturumu yenilenemedi; manuel yeniden bağlantı gerekiyor.")
                    persist_state(state)
                application.state.v25_execution["auto"]["last_skip_reason"] = "no_credentials"
                application.state.v25_execution["auto"]["last_cycle_stage"] = "skipped"
                automation_telemetry("AUTOMATION_SKIP reason=no_credentials", reason="no_credentials")
                await asyncio.sleep(5)
                continue
            reconciliation_stage = "account_reconciliation"
            state["last_credential_resolution_failure"] = None
            application.state.v25_execution["monitoring_credentials_stale_since"] = None
            await reconcile_with_prefetch(application, credentials=credentials)
            reconciliation_stage = "automatic_cycle"
            await automatic_cycle(application, credentials=credentials)
            state = application.state.v25_execution
            if state["auto"].get("last_cycle_stage") != "error":
                state["heartbeat"].update({"last_successful_cycle": now_iso(), "last_successful_cycle_epoch": time.time()})
                persist_state(state)
            backoff = 5
            application.state.v25_execution["connection"]["retry_count"] = 0
            await asyncio.sleep(RECONCILE_SECONDS)
        except asyncio.CancelledError:
            raise
        except LiveRateLimitError as exc:
            automation_telemetry("AUTOMATION_SKIP reason=binance_rate_limited", reason="binance_rate_limited")
            state = application.state.v25_execution
            if (
                exc.request_method == "GET"
                and exc.request_path in PUBLIC_PATHS
            ):
                # Herkese açık piyasa verisi (Render çıkışı) hız sınırı hiçbir aşamada hesabı/ARM'ı kilitlemez:
                # imzalı hesap yolu ayrı IP'dir ve sağlamdır. Yalnız bekleriz.
                backoff_wait = min(15.0, rate_limit_backoff_seconds(exc, backoff))
                state["connection"].update({"last_checked": now_iso(), "last_error": None})
                state["connection"]["retry_count"] = 0
                add_event(
                    state,
                    "LIVE_MARKET_RATE_LIMIT_WAIT",
                    "Binance piyasa verisi hız sınırında; Original V2 oturumu ve ARM korunarak bekleniyor.",
                    endpoint=exc.request_path,
                    retry_after_seconds=exc.retry_after,
                )
                persist_state(state)
                await asyncio.sleep(backoff_wait)
                backoff = min(60, backoff * 2) if exc.retry_after is None else 5
                continue
            if account_rate_limit_active(state) and exc.request_method in {None, "GET"}:
                persist_state(state)
                await asyncio.sleep(min(5.0, account_rate_limit_wait_seconds(state)))
                continue
            from . import original_v2_live
            if original_v2_live.running(state):
                original_v2_live.pause(state, sanitized_exception_message(exc))
            state["connected"] = False
            state["connection"].update({"last_checked": now_iso(), "last_error": str(exc)[:240]})
            state["connection"]["retry_count"] = int(state["connection"].get("retry_count") or 0) + 1
            lock_reconciliation_failure(state)
            record_live_lock_reason(state, "BINANCE_MARKET_RATE_LIMITED" if reconciliation_stage == "automatic_cycle" else "BINANCE_ACCOUNT_RATE_LIMITED")
            persist_state(state)
            await asyncio.sleep(rate_limit_backoff_seconds(exc, backoff))
            backoff = min(60, backoff * 2) if exc.retry_after is None else 5
        except LiveExchangeError as exc:
            if exc.transient_read_failure and not exc.unknown_execution:
                state = application.state.v25_execution
                if (
                    reconciliation_stage == "automatic_cycle"
                    and exc.request_method == "GET"
                    and exc.request_path == "/fapi/v1/income"
                ):
                    state["auto"].update({
                        "last_skip_reason": "daily_risk_data_unavailable",
                        "last_cycle_stage": "skipped",
                        "last_error": "Günlük zarar verisi geçici olarak okunamadı; yeni giriş yapılmadı.",
                    })
                    state["connection"].update({
                        "last_checked": now_iso(),
                        "last_error": "Binance GET /fapi/v1/income geçici zaman aşımına uğradı.",
                    })
                    add_event(
                        state,
                        "LIVE_DAILY_RISK_DATA_RETRY",
                        "Günlük zarar verisi okunamadı; yeni giriş yapılmadan sonraki güvenli deneme beklenecek.",
                        method="GET",
                        endpoint="/fapi/v1/income",
                        error_type=type(exc.__cause__).__name__ if exc.__cause__ else None,
                    )
                    persist_state(state)
                    await asyncio.sleep(backoff)
                    backoff = min(60, backoff * 2)
                    continue
                if mark_transient_market_data_failure(state, exc):
                    state["connected"] = False
                    state["connection"].update({"last_checked": now_iso(), "last_error": str(exc)[:240]})
                    persist_state(state)
                    await asyncio.sleep(1)
                    continue
            from . import original_v2_live
            if original_v2_live.running(application.state.v25_execution):
                original_v2_live.pause(application.state.v25_execution, sanitized_exception_message(exc))
            record_execution_loop_failure(application, exc, reconciliation_stage)
            await asyncio.sleep(backoff)
            backoff = min(60, backoff * 2)
        except Exception as exc:
            record_execution_loop_failure(application, exc, reconciliation_stage)
            await asyncio.sleep(backoff)
            backoff = min(60, backoff * 2)


CLOSE_TARGET_FAST_SECONDS = 0.5  # hedef olan pozisyon için yarım saniyede bir (en fazla 2 sembolde); hedef yoksa hiç istek atmaz
CLOSE_TARGET_FAST_MAX_SYMBOLS = 5


def close_target_touched(state: dict[str, Any], symbol: str, book: dict[str, Any]) -> bool:
    """Kimlik gerektirmeyen ön eleme: bu sembolün kapanış hedefi, gerçek çıkış fiyatında (LONG bid / SHORT ask) dokunuldu mu?

    Yalnız "bakmaya değer mi" kararı verir; kapatma kararı yine `manual_close_target_step` içinde gerçek pozisyonla alınır.
    Ön eleme gevşektir (plan miktarı/girişi ile hesaplar); veri eksikse False: o durumda ana döngü (~10 sn) yedek olur."""
    from . import manual_close_target

    fee_rate = Decimal(str(sanitize_execution_policy(state.get("policy") or {})["fee_bps_per_side"])) / Decimal(10_000)
    for plan in state.get("plans", {}).values():
        if not isinstance(plan, dict) or plan.get("symbol") != symbol or not isinstance(plan.get("close_target"), dict):
            continue
        if plan.get("source") != "MANUAL" or plan.get("status") in {"KAPANDI", "İPTAL", "KAPATMA EMRİ GÖNDERİLDİ"}:
            continue
        direction = str(plan.get("direction") or "").upper()
        price = manual_close_target.exit_side_price(direction, book.get("bidPrice"), book.get("askPrice"))
        mid = None
        try:
            mid = (Decimal(str(book.get("bidPrice"))) + Decimal(str(book.get("askPrice")))) / 2
        except Exception:  # noqa: BLE001
            pass
        quantity = plan.get("requested_quantity", plan.get("quantity"))
        for candidate in (price, mid):
            if candidate is not None and manual_close_target.reached(plan["close_target"], direction, candidate, plan.get("entry_price"), quantity, fee_rate):
                return True
    return False


async def close_target_fast_loop(application: Any) -> None:
    """Kapanış hedefi olan pozisyonlara yarım saniyede bir bakar.

    Eskiden 2 sn'de bir işaret fiyatına bakılıyordu; hızlı coinde fiyat hedefe değip hemen dönünce yakalanmıyordu.
    Şimdi yalnız hedefi olan sembollerin alış/satış fiyatı (halka açık, kimliksiz) okunur; hedefe dokunulduysa gerçek
    pozisyon okunup aynı `run_manual_close_targets` adımı aynı kilit altında çalışır. Hedef yoksa sessizce bekler."""
    while not getattr(application.state, "v25_execution_stopping", False):
        try:
            state = application.state.v25_execution
            symbols = sorted({
                str(plan.get("symbol")) for plan in state.get("plans", {}).values()
                if isinstance(plan, dict) and isinstance(plan.get("close_target"), dict) and plan.get("source") == "MANUAL"
                and plan.get("status") not in {"KAPANDI", "İPTAL", "KAPATMA EMRİ GÖNDERİLDİ"} and plan.get("symbol")
            })[:CLOSE_TARGET_FAST_MAX_SYMBOLS]
            await asyncio.sleep(CLOSE_TARGET_FAST_SECONDS if len(symbols) <= 2 else CLOSE_TARGET_FAST_SECONDS * 2)
            if not symbols or state["lock"].locked() or account_rate_limit_active(state):
                continue
            public = public_client_for(application)
            fetched = await asyncio.gather(*(public.public_get("/fapi/v1/ticker/bookTicker", {"symbol": symbol}) for symbol in symbols), return_exceptions=True)
            books = {symbol: row for symbol, row in zip(symbols, fetched) if isinstance(row, dict)}
            due = [symbol for symbol, row in books.items() if close_target_touched(state, symbol, row)]
            if not due:
                continue
            credentials = await auto_session_credentials(application, state)
            if not usable_live_credentials(credentials):
                continue
            client = client_for_with_credentials(application, credentials)
            positions: dict[str, Any] = {}
            for symbol in due:
                position = await live_plan_position(client, symbol)
                if position is not None:
                    positions[symbol] = position
            if not positions:
                continue
            async with state["lock"]:
                await run_manual_close_targets(client, state, positions, books)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - hızlı bakış ana korumayı asla etkilemez
            logger.warning("CLOSE_TARGET_FAST_SKIPPED error=%s", type(exc).__name__)
            await asyncio.sleep(5)


async def execution_supervisor(application: Any) -> None:
    backoff = 5
    while not getattr(application.state, "v25_execution_stopping", False):
        worker = asyncio.create_task(execution_loop(application))
        application.state.v25_execution_worker_task = worker
        try:
            try:
                await worker
            except asyncio.CancelledError:
                current = asyncio.current_task()
                if getattr(application.state, "v25_execution_stopping", False) or (current is not None and current.cancelling()):
                    raise
                failure = RuntimeError("LIVE execution worker unexpectedly cancelled.")
            except Exception as exc:
                failure = exc
            else:
                failure = RuntimeError("LIVE execution worker unexpectedly returned.")
            if getattr(application.state, "v25_execution_stopping", False):
                return
            try:
                record_execution_loop_failure(application, failure, "execution_task")
                add_event(application.state.v25_execution, "LIVE_EXECUTION_RESTART", "Canlı yürütme görevi beklenmedik şekilde bitti; backoff sonrası yeniden başlatılıyor.", backoff_seconds=backoff)
            except Exception as reporting_error:
                logger.error("LIVE execution restart diagnostic failed: %s", sanitized_exception_message(reporting_error))
            await asyncio.sleep(backoff)
            backoff = min(60, backoff * 2)
        finally:
            if not worker.done():
                worker.cancel()
                await asyncio.gather(worker, return_exceptions=True)


def new_member_state(application: Any, user_id: str) -> dict[str, Any]:
    state = initial_state()
    state["lock"] = SymbolAwareLock()
    state["_app"] = application
    state["_live_user_id"] = user_id
    # A member without a saved snapshot has nothing to recover; recovery_ready stays False
    # until the normal recovery check, exactly like the shared engine after a restart.
    state["recovery_loaded"] = True
    state["recovery_ready"] = False
    state["recovery_error"] = None
    return state


def grid_recovery_task(application: Any) -> asyncio.Task:
    """Açılışta bu hesabın (çok üyelide: bağlı üyenin) döngüsü durmuş canlı grid'lerini kurtarır: canlı durum hazır olunca
    grid sahibinin kasadaki anahtarıyla borsayla eşitler, korumaları doğrular, ancak sonra döngüyü başlatır."""
    from . import grid_live, live_registry
    state = application.state.v25_execution
    member = str(state.get("_live_user_id") or "") if live_registry.registry_of(application) is not None else ""
    if member:
        try:
            owner_id = str(observation.OWNER_ID_PROVIDER() or "") if observation.OWNER_ID_PROVIDER else ""
        except Exception:  # noqa: BLE001 - sahip bilinmiyorsa sahipsiz eski kayıtlara dokunulmaz
            owner_id = ""
        user_id, owner = member, member == owner_id
    else:
        user_id, owner = None, True   # tek kullanıcı modu: defterdeki tüm canlı grid'ler bu hesabındır

    async def recover() -> None:
        from . import dca_live
        dca_runner = dca_live.runner_for(application)         # DCA botları da açılışta aynı kurallarla kurtarılır (eşitle → koru → döngü)
        dca_runner.cycle_planner = dca_live_cycle_planner(application, dca_runner)
        async def one(runner: Any) -> None:
            try:
                await grid_live.startup_recovery(
                    application, state, user_id=user_id, owner=owner,
                    credentials=lambda: auto_session_credentials(application, state),
                    entry_authority=lambda: live_entry_authority_open(state),
                    **({} if runner is None else {"runner": runner}),
                )
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - kurtarma hatası canlı döngüyü durdurmaz; korumalar borsada
                logger.warning("LIVE_GRID_STARTUP_RECOVERY_FAILED type=%s", type(exc).__name__)

        await asyncio.gather(one(None), one(dca_runner))      # biri takılsa diğeri beklemez

    return asyncio.create_task(recover(), name="live-grid-startup-recovery")


async def member_engine(application: Any) -> None:
    """One member's own control loop and Binance stream. Runs inside a task bound to that member."""
    stream = asyncio.create_task(live_user_stream_loop(application))
    grids = grid_recovery_task(application)
    try:
        await execution_supervisor(application)
    finally:
        stream.cancel()
        grids.cancel()
        await asyncio.gather(stream, grids, return_exceptions=True)


def init_v25_execution(application: Any) -> None:
    from . import live_registry
    if live_registry.enabled():
        registry = live_registry.LiveRegistry(application, new_member_state, member_engine)
        application.state.live_registry = registry
        observation.OWNER_ID_PROVIDER = lambda: (application.state.v22_commercial["state"].get("owner_user_id") or "")
        registry.system["recovery_loaded"] = False  # the startup restore runs once, like the shared engine
        application.state.v25_execution_stopping = False
        add_event(registry.system, "V25_START", "V25 Live Guard başladı (çok kullanıcılı mod); canlı giriş ve otomasyon güvenlik için kapalı.")
        return
    state = load_state()
    state["lock"] = SymbolAwareLock()
    state["_app"] = application
    state["recovery_loaded"] = not bool(os.getenv("DATABASE_URL", "").strip())
    state["recovery_ready"] = state["recovery_loaded"]
    state["recovery_error"] = None if state["recovery_ready"] else "PostgreSQL recovery pending."
    application.state.v25_execution = state
    add_event(state, "V25_START", "V25 Live Guard başladı; canlı giriş ve otomasyon güvenlik için kapalı.")
    application.state.v25_execution_stopping = False
    application.state.v25_execution_task = asyncio.create_task(execution_supervisor(application))
    application.state.v25_live_stream_task = asyncio.create_task(live_user_stream_loop(application))
    application.state.v25_close_target_task = asyncio.create_task(close_target_fast_loop(application))
    application.state.v25_grid_recovery_task = grid_recovery_task(application)


async def shutdown_v25_execution(application: Any) -> None:
    from . import live_registry
    application.state.v25_execution_stopping = True
    registry = live_registry.registry_of(application)
    if registry is not None:
        await registry.stop_engines()
        persistence_tasks = list(getattr(application.state, "_v25_persistence_tasks", set()))
        if persistence_tasks:
            await asyncio.gather(*persistence_tasks, return_exceptions=True)
        for member_state in registry.states.values():
            member_state["armed_until"] = 0.0
            member_state["auto"]["enabled"] = False
            member_state["auto"]["session_until"] = 0.0
            persist_state(member_state)
        persistence_tasks = list(getattr(application.state, "_v25_persistence_tasks", set()))
        if persistence_tasks:
            await asyncio.gather(*persistence_tasks, return_exceptions=True)
        await asyncio.to_thread(observation.shutdown)
        return
    state = getattr(application.state, "v25_execution", None)
    tasks = [
        task for task in (
            getattr(application.state, "v25_execution_task", None),
            getattr(application.state, "v25_execution_worker_task", None),
            getattr(application.state, "v25_live_stream_task", None),
            getattr(application.state, "v25_close_target_task", None),
        )
        if task is not None
    ]
    for task in tasks:
        task.cancel()
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)
    persistence_tasks = list(getattr(application.state, "_v25_persistence_tasks", set()))
    if persistence_tasks:
        await asyncio.gather(*persistence_tasks, return_exceptions=True)
    if state:
        state["armed_until"] = 0.0
        state["auto"]["enabled"] = False
        state["auto"]["session_until"] = 0.0
        persist_state(state)
    await asyncio.to_thread(observation.shutdown)


@router.get("/status")
async def v25_status(request: Request, fresh: bool = Query(default=False)) -> dict[str, Any]:
    # Ölçüm: yalnızca yavaş (>1 sn) durum isteklerinde, hangi aşamada beklendiğini tek satırla kaydeder.
    timing_started = time.monotonic()
    timing_enter = time.time()
    timing: dict[str, float] = {}
    try:
        return await _v25_status_inner(request, fresh, timing, timing_started)
    finally:
        total = time.monotonic() - timing_started
        if total > 1.0:
            logger.info("V25_STATUS_SLOW fresh=%s total_ms=%s enter_epoch=%.1f stages_ms=%s", fresh, round(total * 1000), timing_enter,
                        {key: round(value * 1000) for key, value in timing.items()})


async def _v25_status_inner(request: Request, fresh: bool, timing: dict[str, float], started: float) -> dict[str, Any]:
    from .exchange_connections import ensure_session_cache

    user = execution_owner(request)
    mark = time.monotonic()
    await ensure_session_cache(request)
    timing["session_cache"] = time.monotonic() - mark
    execution_owner(request)
    state = request.app.state.v25_execution
    api_key, secret_key, _ = live_credentials_status(request)
    snapshot = state.get("snapshot") or {}
    if (
        live_access.role_ok(user.get("role")) and usable_live_credentials((api_key, secret_key))
        and (not state.get("connected") or snapshot.get("wallet_balance") is None
             or state.get("snapshot_session_id") != live_owner_binding(request))
    ):
        from . import account_settings

        if not await account_settings.enabled(request, user):
            raise HTTPException(403, "LIVE hesap bağlantısı için önce 2FA'yı etkinleştirin.")
        guard_execution_ownership(request, claim=True)
        mark = time.monotonic()
        try:
            return await connect_read_only_for_request(request.app, request)
        finally:
            timing["connect_read_only"] = time.monotonic() - mark
    schedule_ledger_warmup(request.app, (api_key, secret_key))
    if fresh and state.get("connected") and usable_live_credentials((api_key, secret_key)):
        # Yeni açılan işlem ekranda geç görünmesin: ekran "taze oku" isterse saklı hesap görüntüsü Binance'ten yenilenir.
        # En fazla 3 sn'de bir (her okuma ~90 ağırlık; Binance dakikalık sınırı 2400); hata olursa sessizce eski görüntüyle devam edilir (durum ucu asla bozulmaz).
        if time.monotonic() - float(state.get("_fresh_snapshot_at") or 0.0) > 3.0 and not state["lock"].locked():
            state["_fresh_snapshot_at"] = time.monotonic()
            mark = time.monotonic()
            try:
                client = client_for(request.app, request)
                update_account_snapshot(state, await asyncio.wait_for(account_snapshot(client, source="status_fresh"), timeout=4.0))
            except Exception:
                logger.info("LIVE_STATUS_FRESH_SKIPPED")
            timing["fresh_snapshot"] = time.monotonic() - mark
    mark = time.monotonic()
    result = public_status(request.app, request)
    timing["public_status"] = time.monotonic() - mark
    return result


def history_record_warning(errors: list[dict[str, str]], symbol: str, field: str) -> None:
    logger.warning("LIVE history skipped invalid record field: %s", field)
    errors.append({"symbol": symbol, "message": f"Geçmiş kaydındaki geçersiz {field} alanı atlandı; diğer kayıtlar okunmaya devam ediyor."})


def history_order_id(value: Any) -> int | None:
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        raise ValueError("Invalid order identity")
    if isinstance(value, int):
        result = value
    elif isinstance(value, str) and value.strip().isascii() and value.strip().isdecimal():
        result = int(value.strip())
    else:
        raise ValueError("Invalid order identity")
    if result < 0:
        raise ValueError("Invalid order identity")
    return result or None


def history_tracked_identities(
    plans: dict[str, Any], errors: list[dict[str, str]],
) -> tuple[set[int], set[str]]:
    order_ids: set[int] = set()
    client_ids: set[str] = set()
    for plan in plans.values():
        if not isinstance(plan, dict):
            history_record_warning(errors, "*", "plan")
            continue
        for field in ("exchange_order_ids", "entry_order_id", "close_client_order_ids", "entry_client_order_id"):
            value = plan.get(field)
            # Legacy JSONB snapshots can contain null or a single identity instead of a list.
            values = value if isinstance(value, list) else [value]
            invalid = False
            for item in values:
                try:
                    if field in {"exchange_order_ids", "entry_order_id"}:
                        order_id = history_order_id(item)
                        if order_id is not None:
                            order_ids.add(order_id)
                    elif item is not None and item != "":
                        if not isinstance(item, str):
                            raise ValueError("Invalid client identity")
                        client_ids.add(item)
                except ValueError:
                    invalid = True
            if invalid:
                history_record_warning(errors, "*", field)
    return order_ids, client_ids


def history_project_row(row: dict[str, Any], fields: dict[str, str]) -> dict[str, Any]:
    result = {}
    for target, source in fields.items():
        value = row.get(source)
        if value is not None and (
            isinstance(value, bool) or not isinstance(value, (str, int, float))
            or isinstance(value, float) and not math.isfinite(value)
        ):
            raise ValueError(source)
        result[target] = value
    return result


@router.get("/history")
async def v25_history(
    request: Request,
    symbol: str | None = Query(default=None, min_length=5, max_length=20),
    limit: int = Query(default=1000, ge=1, le=1000),
) -> dict[str, Any]:
    """Read-only Binance history for fills without a matching V25 plan."""
    execution_owner(request)
    state = request.app.state.v25_execution
    try:
        client = client_for(request.app, request)
    except LiveExchangeError as exc:
        raise safe_exchange_error(exc) from exc
    requested_symbol = normalize_symbol(symbol) if symbol else None
    known_symbols = {
        str(item.get("symbol") or "").upper()
        for item in state.get("events", [])
        if isinstance(item, dict) and item.get("symbol")
    }
    known_symbols.update(
        str(item.get("symbol") or "").upper()
        for item in state.get("plans", {}).values()
        if isinstance(item, dict) and item.get("symbol")
    )
    errors: list[dict[str, str]] = []
    start_time = int((time.time() - 180 * 24 * 60 * 60) * 1000)
    bootstrap_income: dict[str, list[dict[str, Any]]] = {}
    if requested_symbol:
        symbols = [requested_symbol]
    else:
        try:
            income_payload = await client.signed("GET", "/fapi/v1/income", {"incomeType": "REALIZED_PNL", "startTime": start_time, "limit": limit})
            for row in response_rows(income_payload):
                if not isinstance(row, dict) or str(row.get("incomeType") or "") != "REALIZED_PNL":
                    continue
                item_symbol = str(row.get("symbol") or "").upper()
                if item_symbol.endswith("USDT"):
                    bootstrap_income.setdefault(item_symbol, []).append(row)
        except LiveExchangeError as exc:
            errors = [{"symbol": "*", "message": sanitized_exception_message(exc)}]
            bootstrap_income = {}
        symbols = sorted(set(item for item in known_symbols if item.endswith("USDT")) | set(bootstrap_income))[:12]
    tracked_order_ids, tracked_client_ids = history_tracked_identities(state.get("plans", {}), errors)
    external_trades: list[dict[str, Any]] = []
    external_income: list[dict[str, Any]] = []
    for item_symbol in symbols:
        try:
            trades_payload = await client.signed("GET", "/fapi/v1/userTrades", {"symbol": item_symbol, "startTime": start_time, "limit": limit})
            income_payload = bootstrap_income[item_symbol] if item_symbol in bootstrap_income else await client.signed("GET", "/fapi/v1/income", {"symbol": item_symbol, "incomeType": "REALIZED_PNL", "startTime": start_time, "limit": limit})
        except LiveExchangeError as exc:
            errors.append({"symbol": item_symbol, "message": sanitized_exception_message(exc)})
            continue
        for row in response_rows(trades_payload):
            if not isinstance(row, dict):
                continue
            try:
                order_id = history_order_id(row.get("orderId"))
                client_order_id = row.get("clientOrderId")
                if client_order_id is not None and not isinstance(client_order_id, str):
                    raise ValueError("clientOrderId")
                projected = history_project_row(row, {
                    "trade_id": "id", "side": "side", "price": "price", "quantity": "qty",
                    "realized_pnl": "realizedPnl", "commission": "commission",
                    "commission_asset": "commissionAsset", "time": "time", "position_side": "positionSide",
                })
            except ValueError:
                history_record_warning(errors, item_symbol, "userTrades")
                continue
            if order_id in tracked_order_ids or client_order_id in tracked_client_ids:
                continue
            external_trades.append({
                "symbol": item_symbol,
                "order_id": order_id,
                **projected,
            })
        for row in response_rows(income_payload):
            if not isinstance(row, dict) or str(row.get("incomeType") or "") != "REALIZED_PNL":
                continue
            try:
                projected = history_project_row(row, {
                    "income": "income", "asset": "asset", "time": "time",
                    "transaction_id": "tranId", "info": "info",
                })
            except ValueError:
                history_record_warning(errors, item_symbol, "income")
                continue
            external_income.append({"symbol": item_symbol, **projected})
    return {
        "read_only": True,
        "label": "EXTERNAL / NOT MANAGED BY V25",
        "symbols": symbols,
        "external_trades": external_trades,
        "external_income": external_income,
        "errors": errors,
    }


@router.get("/mtf/history")
async def v25_mtf_history(request: Request, hours: int = Query(default=48, ge=24, le=48)) -> dict[str, Any]:
    """Return the persisted MTF decisions and the non-production OR simulation."""
    execution_owner(request)
    state = request.app.state.v25_execution
    cutoff = time.time() - hours * 60 * 60
    history = [
        row for row in prune_mtf_decision_history(state.get("mtf_decision_history"))
        if float(row.get("timestamp_epoch") or 0) >= cutoff
    ]
    return {
        "window_hours": hours,
        "records": history,
        "or_gate_simulation": summarize_mtf_relaxation(history, min_confidence=float(state["policy"]["min_confidence"])),
        "production_gate_unchanged": True,
    }


@router.get("/market/candles")
async def v25_market_candles(
    request: Request,
    symbol: str = Query(min_length=5, max_length=20),
    interval: Literal["1m", "5m", "15m", "1h", "4h"] = "15m",
    limit: int = Query(default=360, ge=50, le=500),
) -> dict[str, Any]:
    """Owner-only live chart feed; never exposes credentials to the browser."""
    execution_owner(request)
    try:
        normalized = normalize_symbol(symbol)
        candles, last_open_time = await live_candles(public_client_for(request.app), normalized, interval, limit)
        return {
            "symbol": normalized,
            "interval": interval,
            "candles": candles,
            "last_open_time": last_open_time,
            "updated_at": now_iso(),
            "orders_created": False,
        }
    except (LiveExchangeError, BinanceDemoError) as exc:
        raise safe_exchange_error(exc) from exc


async def connect_read_only_for_request(application: Any, request: Request, *, actor: str | None = None) -> dict[str, Any]:
    user = execution_owner(request)
    actor = str(user["id"])
    state = application.state.v25_execution
    try:
        async with state["lock"]:
            client = client_for(application, request)
            snapshot = await account_snapshot(client, cached=True, source="browser_connect")
            _, _, fingerprint = live_credentials_status(request)
            binding = live_owner_binding(request)
            update_account_snapshot(state, snapshot, session_binding=binding)
            trading_account_id = current_trading_account_id(state, request, fingerprint)
            state["live_session_authorization"] = {
                "session_id": binding,
                "user_id": str(actor or ""),
                "fingerprint": fingerprint or "",
                "trading_account_id": trading_account_id,
                "policy_digest": policy_digest(state["policy"]),
                "auth_version": user.get("auth_version"),
                "auth_expires_at_epoch": None,
            }
            if not state.get("reconciliation_required") and not unresolved_execution_evidence(state):
                state["recovery_ready"] = True
                state["recovery_error"] = None
            state["connected"] = True
            state["connection"].update({"last_checked": now_iso(), "last_error": None, "clock_offset_ms": client.time_offset_ms})
            add_event(state, "READ_ONLY_CONNECTED", "Canlı hesap salt-okunur bağlantısı doğrulandı; emir gönderilmedi.", actor=actor)
            persist_state(state)
        return public_status(application, request)
    except (LiveExchangeError, BinanceDemoError) as exc:
        if isinstance(exc, LiveRateLimitError) and account_rate_limit_active(state):
            persist_state(state)
            raise safe_exchange_error(exc) from exc
        state["connected"] = False
        state["snapshot_session_id"] = ""
        state["snapshot"] = {}
        state["connection"].update({"last_checked": now_iso(), "last_error": str(exc)[:240]})
        raise safe_exchange_error(exc) from exc


@router.post("/session/recover")
async def v25_recover_session(request: Request, body: AutoStartConfirmation) -> dict[str, Any]:
    from . import exchange_connections
    from . import account_settings

    user = execution_owner(request)
    state = request.app.state.v25_execution
    if body.confirmation != "LIVE OTURUMUNU GERİ BAĞLA":
        raise HTTPException(422, "LIVE oturumu geri bağlama onayı gerekli.")
    await account_settings.require_totp(request, user, body.totp_code or "", required=True)
    if not state.get("recovery_loaded") or getattr(request.app.state, "db_pool", None) is None:
        raise HTTPException(503, "Kalıcı LIVE durumu yüklenmeden hesap bağlanamaz.")
    async with state["lock"]:
        authorization = state.get("live_session_authorization") or {}
        if auto_session_is_active(state) or float(state.get("armed_until") or 0) > time.time():
            raise HTTPException(409, "LIVE otomasyonu veya ARM etkin; oturum şu anda geri bağlanamaz.")
        if state.get("reconciliation_required") or state.get("execution_state") == "UNKNOWN" or unresolved_execution_evidence(state):
            raise HTTPException(409, "LIVE yürütme durumu belirsiz; önce kurtarma kontrolü yapılmalıdır.")

        api_key, secret_key = session_credentials_for_request(request, "LIVE", active_only=True)
        if not api_key or not secret_key:
            raise HTTPException(412, "OWNER hesabına kayıtlı etkin LIVE Binance anahtarı bulunamadı.")
        try:
            verified_account = await exchange_connections._verify_request_credentials(
                request, "LIVE", api_key, secret_key,
            )
        except exchange_connections.VaultError as exc:
            raise exchange_connections._exchange_test_http_exception(exc) from exc

        verified_identity = exchange_connections.account_identity(
            {"uid": verified_account.get("account_identity")},
            "LIVE",
            credential_fingerprint(api_key),
        )
        previous_identity = str(authorization.get("trading_account_id") or "")
        if not previous_identity or verified_identity != previous_identity:
            raise HTTPException(403, "LIVE oturumu yalnız aynı Binance hesabına geri bağlanabilir.")

        revision = state.get("persistence_revision", 0)
        armed_until = state.get("armed_until", 0)
        changed_fields = (
            "snapshot", "snapshot_session_id", "live_session_authorization",
            "web_consent", "policy_ack_digest", "armed_until", "auto",
            "auto_authorization", "live_auto_trade", "real_trading_locked",
            "connected", "recovery_ready", "recovery_error", "connection",
            "events", "persistence_revision",
        )
        before = {key: deepcopy(state[key]) for key in changed_fields}
        client = client_for_with_credentials(request.app, (api_key, secret_key))
        try:
            snapshot = await account_snapshot(client, cached=False, source="owner_session_recovery")
        except (LiveExchangeError, BinanceDemoError) as exc:
            raise safe_exchange_error(exc) from exc
        if state.get("persistence_revision", 0) != revision or state.get("armed_until", 0) != armed_until:
            raise HTTPException(409, "LIVE durumu kontrol sırasında değişti; lütfen tekrar deneyin.")
        collections = ("positions", "open_orders", "open_algo_orders")
        if (
            snapshot.get("open_algo_orders_available") is not True
            or any(not isinstance(snapshot.get(key), list) for key in collections)
            or any(snapshot[key] for key in collections)
        ):
            raise HTTPException(409, "Binance hesabında açık pozisyon veya emir var; LIVE bağlantısı geri yüklenemez.")
        snapshot_identity = str(snapshot.get("account_identity") or "").strip()
        if snapshot_identity and f"BINANCE:LIVE:{snapshot_identity}" != previous_identity:
            raise HTTPException(403, "LIVE oturumu yalnızca aynı Binance hesabına yeniden bağlanabilir.")

        fingerprint = credential_fingerprint(api_key)
        binding = live_owner_binding(request)
        update_account_snapshot(state, snapshot, session_binding=binding)
        state["live_session_authorization"] = {
            **authorization,
            "session_id": binding,
            "user_id": str(user["id"]),
            "fingerprint": fingerprint,
            "trading_account_id": verified_identity,
            "policy_digest": policy_digest(state["policy"]),
            "auth_version": user.get("auth_version"),
            "auth_expires_at_epoch": None,
        }
        state["web_consent"] = initial_state()["web_consent"]
        state["policy_ack_digest"] = None
        state["armed_until"] = 0.0
        state["auto"].update({"enabled": False, "session_until": 0.0})
        state["auto_authorization"] = initial_state()["auto_authorization"]
        state["live_auto_trade"] = False
        state["real_trading_locked"] = True
        state["connected"] = True
        state["recovery_ready"] = True
        state["recovery_error"] = None
        state["connection"].update({
            "last_checked": now_iso(),
            "last_error": None,
            "clock_offset_ms": getattr(client, "time_offset_ms", 0),
        })
        add_event(state, "READ_ONLY_CONNECTED", "Canlı hesap salt-okunur bağlantısı OWNER hesabına yeniden bağlandı; emir gönderilmedi.", actor=str(user["id"]))
        try:
            write_status = await persist_state_awaited(state)
        except Exception as exc:
            state.update(before)
            state.update(before)
            raise HTTPException(503, "LIVE durumu kalıcı olarak kaydedilemedi; bağlantı geri alındı.") from exc
        if write_status not in {"INSERTED", "UPDATED"}:
            state.update(before)
            raise HTTPException(503, "LIVE durumu kalıcı olarak kaydedilemedi; bağlantı geri alındı.")
    result = public_status(request.app, request)
    return {"ok": True, **result, "entries_enabled": False, "orders_created": False}


@router.post("/connect/read-only")
async def v25_connect(request: Request, body: Confirmation) -> dict[str, Any]:
    user = execution_owner(request)
    from .exchange_connections import _require_live_mfa
    await _require_live_mfa(request, user, body.totp_code)
    if body.confirmation.strip().upper() != "LIVE HESABINI DOĞRULA":
        raise HTTPException(422, "Salt-okunur LIVE bağlantısı için LIVE HESABINI DOĞRULA yazın.")
    return await connect_read_only_for_request(request.app, request, actor=str(user["id"]))


@router.put("/policy")
async def v25_policy(request: Request, body: PolicyUpdate) -> dict[str, Any]:
    user = execution_owner(request)
    await require_live_understanding(request, user, body.understood)
    state = request.app.state.v25_execution
    async with state["lock"]:
        updates = body.model_dump(exclude_none=True, exclude={"totp_code", "understood"})
        if "max_direction_exposure_usdt" in body.model_fields_set:
            updates["max_direction_exposure_usdt"] = body.max_direction_exposure_usdt
        state["policy"] = sanitize_execution_policy({**state["policy"], **updates}, preserve_empty_allowed_symbols=True)
        state["policy_ack_digest"] = None
        state["auto"]["enabled"] = False
        state["auto"]["session_until"] = 0.0
        state["live_auto_trade"] = False
        add_event(state, "POLICY_CHANGED", "Canlı risk limitleri değişti; aktif 24 saatlik izin korunurken otomasyon durduruldu.", actor=user["id"])
        persist_state(state)
    return public_status(request.app, request)


@router.post("/policy/acknowledge")
async def v25_policy_ack(request: Request, body: Confirmation) -> dict[str, Any]:
    user = execution_owner(request)
    await require_live_understanding(request, user, body.understood)
    state = request.app.state.v25_execution
    async with state["lock"]:
        state["policy_ack_digest"] = policy_digest(state["policy"])
        add_event(state, "POLICY_ACK", "Mevcut canlı risk politikası sahibi tarafından onaylandı.", actor=user["id"])
        persist_state(state)
    return public_status(request.app, request)


CONSENT_HOUR_CHOICES = (1, 4, 8, 12, 24)
CONSENT_RENEW_WINDOW_SECONDS = 30 * 60      # izin bitmesine bundan az kaldıysa "İzni yenile" yeniden verir


class ConsentRequest(Confirmation):
    hours: int = Field(default=24, strict=True)   # yalnız 1/4/8/12/24; 24 saatten uzun izin verilemez


@router.post("/consent")
async def v25_web_consent(request: Request, body: ConsentRequest) -> dict[str, Any]:
    """Create a fingerprint-bound, expiring live consent (varsayılan 24 saat; kullanıcı daha kısa süre seçebilir)."""
    hours = getattr(body, "hours", 24)
    if hours not in CONSENT_HOUR_CHOICES:
        raise HTTPException(422, "İzin süresi 1, 4, 8, 12 ya da 24 saat olabilir.")
    consent_seconds = min(float(hours) * 3600.0, float(LIVE_CONSENT_SECONDS))
    user = execution_owner(request)
    await require_live_understanding(request, user, body.understood)
    state = request.app.state.v25_execution
    async with state["lock"]:
        if consent_still_valid(state, request):
            return public_status(request.app, request)      # izin zaten geçerli: tekrar verme, ARM'ı sıfırlama (24 saatte bir izin yeter)
        api_key, secret_key, fingerprint = live_credentials_status(request)
        if not api_key or len(secret_key) < 10 or not fingerprint:
            raise HTTPException(412, "Önce programdaki Borsa Bağlantıları bölümünden canlı Binance API anahtarını kaydedip aktifleştirin.")
        trading_account_id = current_trading_account_id(state, request, fingerprint)
        current_policy_digest = policy_digest(state["policy"])
        state["live_session_authorization"] = {
            "session_id": live_owner_binding(request),
            "user_id": str(user["id"]),
            "fingerprint": fingerprint,
            "trading_account_id": trading_account_id,
            "policy_digest": current_policy_digest,
            "auth_version": user.get("auth_version"),
            "auth_expires_at_epoch": None,
        }
        state["web_consent"] = {
            "accepted_at": now_iso(),
            "expires_at_epoch": time.time() + consent_seconds,
            "key_fingerprint": fingerprint,
            "user_id": str(user["id"]),
            "trading_account_id": trading_account_id,
            "policy_digest": current_policy_digest,
        }
        state["armed_until"] = 0.0
        state["auto"]["enabled"] = False
        state["auto"]["session_until"] = 0.0
        record_live_lock_reason(state, "CONSENT_RENEWED")
        add_event(state, "LIVE_WEB_CONSENT", f"{hours} saatlik canlı risk izni verildi; süre veya API key fingerprint değişene kadar korunur.", actor=user["id"])
        persist_state(state)
    return public_status(request.app, request)


@router.post("/consent/revoke")
async def v25_revoke_web_consent(request: Request, body: Confirmation) -> dict[str, Any]:
    user = execution_owner(request)
    if body.confirmation.strip().upper() != "24 SAATLİK CONSENTİ KALDIR":
        raise HTTPException(422, "Onay için 24 SAATLİK CONSENTİ KALDIR yazın.")
    state = request.app.state.v25_execution
    from . import original_v2_live
    async with state["lock"]:
        if original_v2_live.running(state):
            original_v2_live.pause(state, "OWNER LIVE iznini kaldırdı")
        state["web_consent"] = {"accepted_at": None, "expires_at_epoch": 0.0, "key_fingerprint": None, "user_id": "", "trading_account_id": "", "policy_digest": ""}
        state["armed_until"] = 0.0
        state["auto"]["enabled"] = False
        state["auto"]["session_until"] = 0.0
        record_live_lock_reason(state, "CONSENT_REVOKED")
        add_event(state, "LIVE_WEB_CONSENT_REVOKED", "24 saatlik canlı risk izni kaldırıldı; LIVE kilidi kapatıldı.", actor=user["id"])
        persist_state(state)
    return public_status(request.app, request)


@router.post("/order/test")
async def v25_order_test(request: Request, body: LiveOrderRequest) -> dict[str, Any]:
    user = execution_owner(request)
    state = request.app.state.v25_execution
    try:
        client = client_for(request.app, request)
        # Manuel emirde izin listesi yok (gerçek gönderim de [] ile çalışır); dry-run aynı kuralı kullanmalı.
        spec = await build_live_spec(client, body, state["policy"], allowed_symbols=[], manual_targets=True)
        # Gerçek gönderimdeki tasfiye (likidasyon) güvenliği kuralı dry-run'da da çalışır: aksi halde dry-run geçer, gerçek emir 409 ile reddedilirdi.
        # Stopsuz manuel emirde stop olmadığı için tampon hesaplanamaz; gerçek gönderimdeki gibi atlanır.
        if spec.get("no_stop"):
            spec["liquidation_guard"] = {"verified": False, "skipped": "NO_STOP"}
        else:
            spec["liquidation_guard"] = await live_liquidation_risk(client, spec, sanitize_execution_policy(state["policy"]))
        result = await submit_entry(client, spec, client_id_for("TEST", body.intent_id or uuid.uuid4().hex), test_only=True)
        add_event(state, "LIVE_ORDER_TEST", f"{spec['symbol']} imzalı /order/test doğrulandı; gerçek emir oluşmadı.", actor=user["id"], symbol=spec["symbol"])
        persist_state(state)
        message = "Binance canlı imza ve emir şeması doğrulandı; gerçek emir oluşturulmadı."
        if spec.get("tp2_on_exchange") is False:
            message += " Not: pozisyon küçük olduğu için TP2 ayrı emir olarak konamaz; TP2 payı TP3 ile birlikte kapanır."
        return {"ok": True, "exchange_response": result, "created_order": False, "message": message,
                "notional_usdt": spec["notional_usdt"], "estimated_stop_loss_usdt": spec["estimated_stop_loss_usdt"],
                "tp2_on_exchange": spec.get("tp2_on_exchange")}
    except (LiveExchangeError, BinanceDemoError) as exc:
        raise safe_exchange_error(exc) from exc


class ManualPreflightRequest(BaseModel):
    symbol: str = Field(min_length=3, max_length=24)
    direction: Literal["LONG", "SHORT"]
    margin_usdt: float = Field(ge=5, le=MANUAL_MARGIN_REQUEST_MAX)
    leverage: int = Field(ge=1, le=50)
    entry: float | None = Field(default=None, gt=0)
    stop_loss: float | None = Field(default=None, gt=0)


_PREFLIGHT_BRACKETS: dict[str, tuple[float, Any]] = {}


async def preflight_leverage_brackets(client: BinanceLiveClient, symbol: str) -> Any:
    """Ön kontrol için bakım teminatı dilimleri (imzalı okuma). Ekranda sık çağrıldığı için 2 dakika önbelleklenir; emir göndermez."""
    cached = _PREFLIGHT_BRACKETS.get(symbol)
    if cached is not None and time.monotonic() - cached[0] < 120:
        return cached[1]
    payload = await client.signed("GET", "/fapi/v1/leverageBracket", {"symbol": symbol})
    _PREFLIGHT_BRACKETS[symbol] = (time.monotonic(), payload)
    return payload


@router.post("/order/preflight")
async def v25_order_preflight(request: Request, body: ManualPreflightRequest) -> dict[str, Any]:
    """Manuel emir ön kontrolü: gerçek gönderimdeki hesap kapılarını EMİR GÖNDERMEDEN okuyarak değerlendirir (bkz. manual_preflight).
    Rezervasyon yazmaz, emir göndermez. Okunamazsa ok=None döner (ekran "kontrol edilemedi" gösterir, gönderimi engellemez)."""
    execution_owner(request)
    from . import manual_preflight
    state = request.app.state.v25_execution
    try:
        client = client_for(request.app, request)
        # Ön kontrol yalnız bilgilendirir (gerçek gönderim kapıları kendi taze okumasını yapar). Ekranda her değişiklikte çağrıldığı için
        # önbellekli okunur: aksi halde her çağrı Binance'e ~7 sorgu atıp hesap kilidinde sıraya girer ve gerçek emri 30 sn bekletirdi.
        snapshot = await account_snapshot(client, cached=True, source="manual_preflight")
        symbol = normalize_symbol(body.symbol)
        policy = sanitize_execution_policy(state["policy"])
        estimated_loss = None
        sized_notional: float | None = None
        if body.entry is not None and body.stop_loss is not None and body.entry != body.stop_loss:
            try:
                sized = risk_sized_order(body.entry, body.stop_loss, sanitize_execution_policy({
                    **state["policy"], "max_margin_per_trade": body.margin_usdt, "max_leverage": body.leverage}), atr=None, manual=True)
                estimated_loss = float(sized["estimated_stop_loss_usdt"])
                sized_notional = float(sized["notional_usdt"])
            except (ValueError, KeyError):
                estimated_loss = None
        # Tasfiye güvenliği: gerçek gönderimdeki kuralın aynısı, emir göndermeden. Okunamazsa atlanır (engel sayılmaz).
        liquidation = None
        if sized_notional and body.entry is not None and body.stop_loss is not None:
            try:
                liquidation = manual_preflight.liquidation_check(
                    symbol=symbol, direction=body.direction, entry=body.entry, stop=body.stop_loss, margin_usdt=body.margin_usdt,
                    leverage=body.leverage, notional_usdt=sized_notional, policy=policy,
                    brackets=await preflight_leverage_brackets(client, symbol))
            except (LiveExchangeError, BinanceDemoError, ValueError):
                liquidation = None
        current_spread = await spread_bps(client, symbol)
        validation_error = None
        try:
            validate_live_isolated_snapshot(snapshot, state["policy"])
        except LiveExchangeError as exc:
            validation_error = sanitized_exception_message(exc)
        budget: dict[str, Any] = {"budget_left": None, "committed": 0.0}
        try:
            budget = shared_daily_budget(request.app, state, request, snapshot)
        except AccountRiskUnknown:
            budget = {"budget_left": None, "committed": 0.0}
        side = body.direction if state.get("manual_hedge") and snapshot.get("hedge_mode") else None
        if side:  # gerçek gönderimle aynı görünüm: karşı taraf engel sayılmaz
            snapshot = hedge_entry_snapshot(snapshot, symbol, side)
        occupancy_verified, occupied, occupancy_detail = symbol_occupancy_status(snapshot, symbol)
        readiness_gates = readiness_for(request.app, state, request).get("gates", [])
        report = manual_preflight.build_report(
            symbol=symbol, direction=body.direction, margin_usdt=body.margin_usdt, leverage=body.leverage,
            estimated_loss_usdt=estimated_loss, snapshot=snapshot, policy=policy, daily=live_daily_metrics(state),
            spread_bps=current_spread, active_plans=hedge_entry_plans(state, symbol, side), readiness_gates=readiness_gates,
            budget_left=budget.get("budget_left"), committed=float(budget.get("committed") or 0.0),
            symbol_occupied=(None if not occupancy_verified else bool(occupied)), symbol_occupancy_detail=occupancy_detail,
            grid_busy=grid_symbol_busy(request.app, state, request, symbol), isolated_error=validation_error,
            liquidation=liquidation,
        )
        return {**report, "created_order": False}
    except (LiveExchangeError, BinanceDemoError):
        return {"ok": None, "checks": [], "first_blocker": None, "created_order": False,
                "message": "Ön kontrol şu an yapılamadı; emir gönderiminde kontroller yine çalışır."}


class GridPlanRequest(BaseModel):
    direction: Literal["LONG", "SHORT"]
    start_price: float = Field(gt=0)
    end_price: float = Field(gt=0)
    levels: int = Field(ge=2, le=5)
    stop_loss: float = Field(gt=0)
    total_capital_usdt: float = Field(gt=0)
    total_risk_usdt: float = Field(gt=0)
    leverage: int = Field(ge=1, le=125)


async def _release_hedge_first(request: Request) -> None:
    await release_manual_hedge(request)


@router.post("/grid/plan", dependencies=[Depends(_release_hedge_first)])
async def v25_grid_plan(request: Request, body: GridPlanRequest) -> dict[str, Any]:
    """Hesap-only grid hesaplayıcı: emir göndermez, yalnız risk dağılımını ve hesap sınırlarını gösterir."""
    execution_owner(request)
    from . import manual_grid
    state = request.app.state.v25_execution
    try:
        result = manual_grid.plan_grid(policy=sanitize_execution_policy(state["policy"]), **body.model_dump())
    except manual_grid.GridError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {"ok": True, "created_order": False, "live_orders_enabled": False, "plan": result}


@router.get("/grid/filters")
async def v25_grid_filters(request: Request, symbol: str) -> dict[str, Any]:
    """Grid önizleme için borsanın fiyat/miktar kuralları. Yalnız HERKESE AÇIK piyasa bilgisi (mevcut önbellekli kanal);
    anahtar, imzalı istek ve emir YOK. Bakım teminatı imzalı veri olduğu için burada verilmez."""
    execution_owner(request)
    from . import main as app_main
    from .grid_engine.filters import GridFilterError, extract_symbol_filters
    try:
        response = await app_main.market_data_request(request.app, "/fapi/v1/exchangeInfo")
        response.raise_for_status()
        rules = extract_symbol_filters(response.json(), normalize_symbol(symbol))
    except GridFilterError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:  # ağ/ayrıştırma: ekran "okunamadı" gösterir, plan onaylanmaz
        raise HTTPException(503, "Borsa kuralları şu an okunamadı.") from exc
    return {"ok": True, "created_order": False, "source": "exchangeInfo", "maintenance_rate": None, **rules}


class GridLiveStartRequest(BaseModel):
    symbol: str = Field(min_length=3, max_length=20)
    direction: Literal["LONG", "SHORT", "NEUTRAL"]
    lower: float = Field(gt=0)
    upper: float = Field(gt=0)
    count: int = Field(ge=2, le=20)
    margin_usdt: float = Field(gt=0)
    leverage: int = Field(ge=1, le=125)
    stop: float = Field(gt=0)                          # tek yönlü: stop; nötr: alt stop
    stop_upper: float | None = Field(default=None, gt=0)  # yalnız nötr grid: üst stop
    recycle: bool = False          # True: hedef dolunca aynı kademede yeniden giriş (sürekli grid); nötr grid her zaman turludur
    take_profit_usdt: float | None = Field(default=None, gt=0, le=1_000_000)   # gerçekleşen kâr bu değere ulaşınca yeni giriş durur
    loss_limit_usdt: float | None = Field(default=None, gt=0, le=1_000_000)    # gerçekleşen+açık zarar bu değere ulaşınca grid kapatılır
    profit_lock_usdt: float | None = Field(default=None, gt=0, le=1_000_000)     # kâr bu değere ulaşınca kilit başlar; zirvenin %70'i altına düşerse grid kapatılır
    close_on_target: bool = False                                                  # True: hedef kâra ulaşınca açık pozisyon da kontrollü kapatılır
    preview: bool = False          # True: yalnız planı hesapla; emir, marjin/kaldıraç ayarı ve kayıt yok
    high_leverage_ack: bool = False   # 20x üstü gerçek başlatma için ek onay
    confirmation: str = ""


def grid_actor(user: dict[str, Any]) -> tuple[str, bool]:
    """Grid sahibi kimliği: yalnız kendi grid'lerini görür/yönetir. Yönetici, sahipsiz eski kayıtları da görür."""
    return str(user.get("id") or ""), user.get("role") == "OWNER"


def live_reservation_owner(state: dict[str, Any], request: Request | None) -> str:
    """Rezervasyonun sahibi: isteği yapan kullanıcı (istek yoksa otomatik oturumun sahibi). Tek kullanıcıda boş metin."""
    if request is not None:
        return current_user_id(request)
    return str(((state.get("live_session_authorization") or {}).get("user_id")) or ((state.get("auto_authorization") or {}).get("user_id")) or "")


def _finish_reservation(token: str | None, plan: dict[str, Any] | None, filled: bool = False) -> None:
    """Giriş akışı biterken: emir hiç gitmediyse serbest; emir doldu ya da plan ilerlediyse CONSUMED (risk artık açık pozisyon);
    bekleyen LIMIT ve belirsiz sonuçlar SUBMITTED kalır (sweep / Binance mutabakatı çözer)."""
    status = "FILLED" if filled else (str(plan.get("status")) if isinstance(plan, dict) and plan.get("status") else None)
    try:
        account_reservations.settle_by_plan_status(token, status)
    except account_reservations.ReservationUnavailable:
        logger.warning("RESERVATION_FINISH_FAILED")


_EXCHANGE_GONE_STATUSES = frozenset({"CANCELED", "EXPIRED", "REJECTED", "EXPIRED_IN_MATCH"})


async def reconcile_account_reservations(client: Any, state: dict[str, Any], owner: str, snapshot: dict[str, Any] | None = None,
                                         kinds: frozenset[str] | None = None) -> None:
    """Önceki rezervasyonları plan durumu ve (gerekirse) Binance ile mutabakat eder. Yalnız KESİN kanıtla serbest bırakır:
    erişim hatası, zaman aşımı, tanınmayan emir durumu ya da hesapta aynı coinde pozisyon/emir görünmesi satırı olduğu gibi bırakır
    ve `reserve` yeni girişi reddeder (fail-closed). Hiçbir hata girişi 'canlı yürütme kilidine' çevirmez."""
    plans = {str(p.get("entry_client_order_id")): p for p in state.get("plans", {}).values() if isinstance(p, dict) and p.get("entry_client_order_id")}
    if kinds:
        plans = {}    # EKLEMELİ: tür kapsamlı çağrı (KAIS FARMER) V25 planlarına dayalı kapanışa dokunmaz; yalnız verilen türün satırları çözülür

    def plan_status(client_id: str) -> str | None:
        plan = plans.get(client_id)
        return str(plan.get("status")) if plan and plan.get("status") else None

    open_order_ids = {str(o.get("client_order_id")) for o in (snapshot or {}).get("open_orders", []) if isinstance(o, dict)}
    busy_symbols = {normalize_symbol(str(x.get("symbol") or "")) for key in ("positions", "open_orders")
                    for x in (snapshot or {}).get(key, []) if isinstance(x, dict)}
    for row in account_reservations.sweep(owner, plan_status):
        if kinds and row.get("kind") not in kinds:
            continue      # başka türün (Grid/DCA/Original V2/Manuel) rezervasyonuna dokunulmaz
        outcome = "UNKNOWN"
        try:
            order = await find_order(client, row["symbol"], row["client_order_id"])
        except Exception:  # noqa: BLE001 - ağ, zaman aşımı, hız sınırı, beklenmeyen yanıt: hepsi "doğrulanamadı"
            logger.warning("RESERVATION_RECONCILE_UNVERIFIED symbol=%s", row["symbol"])
            continue
        if order is None:
            # Binance emri bilmiyor. Ama hesapta o coinde açık emir/pozisyon görünüyorsa 'yok' demek güvenli değil.
            if row["client_order_id"] in open_order_ids:
                outcome = "PENDING"
            elif normalize_symbol(row["symbol"]) in busy_symbols:
                outcome = "UNKNOWN"
            else:
                outcome = "GONE"
        else:
            status = str(order.get("status") or "").upper()
            try:
                executed = float(order.get("executedQty") or 0)
            except (TypeError, ValueError):
                executed = None
            if status in {"NEW", "PARTIALLY_FILLED"}:
                outcome = "PENDING"
            elif status == "FILLED" or (executed is not None and executed > 0 and status in _EXCHANGE_GONE_STATUSES):
                outcome = "FILLED"
            elif status in _EXCHANGE_GONE_STATUSES and executed == 0:
                outcome = "GONE"
        account_reservations.resolve(row["token"], outcome)


ACCOUNT_RISK_BUDGET_FLAG = "KAISTRADE_ACCOUNT_RISK_BUDGET"


class AccountRiskUnknown(RuntimeError):
    """Açık pozisyonun riski hesaplanamadı: yeni giriş reddedilir (fail-closed)."""


def account_risk_budget_enabled() -> bool:
    """Hesap seviyesi sıkı risk bütçesi kapısı. Varsayılan AÇIK (sahibinin kararı). Geri alma: ortama
    KAISTRADE_ACCOUNT_RISK_BUDGET=0 yazıp servisi yeniden başlatmak yeter; kod değişikliği gerekmez."""
    return env_flag(ACCOUNT_RISK_BUDGET_FLAG, default=True)


def open_position_risk_usdt(state: dict[str, Any], snapshot: dict[str, Any], skip_symbols: set[str]) -> tuple[float, list[dict[str, Any]]]:
    """Açık pozisyonların stopa kadar kalan zararı (giriş→stop, 0'a tabanlı: kilitlenmiş kâr kredi sayılmaz). Grid'e ait coinler
    atlanır (Grid riski ayrıca sayılır, çift sayım olmaz). Stopu bilinmeyen pozisyon için isolated marjin üst sınırı kullanılır;
    o da bilinmiyorsa AccountRiskUnknown."""
    plans = [p for p in state.get("plans", {}).values() if isinstance(p, dict) and live_plan_is_active(p)]
    total, detail = 0.0, []
    for position in snapshot.get("positions", []) or []:
        if not isinstance(position, dict):
            continue
        symbol = normalize_symbol(str(position.get("symbol") or ""))
        try:
            quantity = abs(float(position.get("quantity") if position.get("quantity") is not None else position.get("positionAmt") or 0))
        except (TypeError, ValueError) as exc:
            raise AccountRiskUnknown(f"{symbol} pozisyon miktarı okunamadı.") from exc
        if quantity == 0 or symbol in skip_symbols:
            continue
        direction = str(position.get("direction") or ("LONG" if float(position.get("positionAmt") or 0) > 0 else "SHORT")).upper()
        try:
            entry = float(position.get("entry_price") if position.get("entry_price") is not None else position.get("entryPrice"))
        except (TypeError, ValueError) as exc:
            raise AccountRiskUnknown(f"{symbol} giriş fiyatı okunamadı.") from exc
        plan = next((p for p in plans if normalize_symbol(str(p.get("symbol") or "")) == symbol
                     and str(p.get("direction") or "").upper() == direction), None)
        risk, basis = None, ""
        try:
            stop = float(plan.get("stop_loss")) if plan else None
        except (TypeError, ValueError):
            stop = None
        if stop is not None and math.isfinite(stop) and stop > 0 and math.isfinite(entry) and entry > 0:
            risk, basis = max(0.0, quantity * ((entry - stop) if direction == "LONG" else (stop - entry))), "STOP"
        else:
            leverage = position.get("leverage") or position.get("applied_leverage")
            try:
                mark = float(position.get("mark_price") or entry)
                if str(position.get("margin_type") or "").lower() == "isolated" and leverage and float(leverage) > 0 and mark > 0:
                    risk, basis = quantity * mark / float(leverage), "ISOLATED_MARGIN"
            except (TypeError, ValueError):
                risk = None
        if risk is None or not math.isfinite(risk):
            raise AccountRiskUnknown(f"{symbol} açık pozisyonunun riski hesaplanamadı (stop ve marjin bilinmiyor).")
        try:                                  # fiyat stopu aşmışsa (gecikme/boşluk) gerçek gerçekleşmemiş zarar stop mesafesinden büyük olabilir
            unrealized_loss = max(0.0, -float(position.get("unrealized_pnl") or 0.0))
        except (TypeError, ValueError):
            unrealized_loss = 0.0
        if math.isfinite(unrealized_loss) and unrealized_loss > risk:
            risk, basis = unrealized_loss, f"{basis}+UNREALIZED"
        total += risk
        detail.append({"symbol": symbol, "risk_usdt": round(risk, 6), "basis": basis})
    return round(total, 6), detail


def live_bot_runners(application: Any) -> list[Any]:
    """Bu süreçte kurulu canlı bot çalıştırıcıları (Grid + DCA + KAIS FARMER görünümü). Risk ve coin doluluğu hepsi üzerinden hesaplanır.
    `live_farmer_runner` yalnız KAIS FARMER açıkken kurulur; kurulu değilse liste eskisiyle birebir aynıdır."""
    state = getattr(application, "state", None)
    farmer = getattr(state, "live_farmer_runner", None)
    if farmer is None:                                              # çok üyeli mod: yalnız şu an bağlı üyenin Farmer'ı (başkasınınki görünmez)
        farmer_registry = getattr(state, "live_farmer_registry", None)
        farmer = farmer_registry.current() if farmer_registry is not None else None
    return [r for r in (getattr(state, "live_grid_runner", None), getattr(state, "live_dca_runner", None), farmer) if r is not None]


def combined_reserved_risk(application: Any, user_id: str, *, owner: bool, exclude: str | None = None) -> dict[str, Any]:
    """Grid + DCA çalıştırıcılarının ayırdığı risk toplamı (aynı alanlar). Okunamayan çalıştırıcı hata fırlatır (çağıran güvenli tarafı seçer)."""
    worst, pending, symbols = 0.0, 0.0, []
    for runner in live_bot_runners(application):
        info = runner.reserved_risk(user_id, owner=owner) if exclude is None else runner.reserved_risk(user_id, owner=owner, exclude=exclude)
        worst += float(info.get("worst_loss_usdt") or 0.0)
        pending += float(info.get("pending_entry_notional_usdt") or 0.0)
        symbols.extend(info.get("symbols") or [])
    return {"worst_loss_usdt": round(worst, 8), "pending_entry_notional_usdt": round(pending, 8), "symbols": symbols, "count": len(symbols)}


def grid_start_account_open_risk(state: dict[str, Any], snapshot: dict[str, Any], grid_symbols: Any) -> float:
    """Grid başlatmada (bayrak açıkken) Grid dışı açık pozisyonların stopa kadar riski; kapalıyken 0. Doğrulanamazsa 503."""
    if not account_risk_budget_enabled():
        return 0.0
    try:
        return open_position_risk_usdt(state, snapshot, {normalize_symbol(str(item)) for item in grid_symbols})[0]
    except AccountRiskUnknown as exc:
        raise HTTPException(503, f"Açık pozisyon riski doğrulanamadı; grid başlatılmadı ({exc}).") from exc


def shared_daily_budget(application: Any, state: dict[str, Any], request: Request | None, snapshot: dict[str, Any] | None = None,
                        limit_override: float | None = None) -> dict[str, Any]:
    """Ortak günlük zarar bütçesi. Eski davranış (bayrak kapalı): bugün kalan hak + Grid'in ayırdığı risk. Bayrak açıkken ek olarak
    açık pozisyon riski düşülür, kontrol tek başına işlem için de yapılır (strict). Limit kullanıcının/stratejinin kendi günlük zarar limitidir (sabit 100 tavanı yok).
    Limit yoksa budget_left None (kontrol yok)."""
    # limit_override: manuel emirde kullanıcının bugünkü seçimi (0 = bugün sınır yok -> kontrol yok).
    try:
        limit = float(limit_override) if limit_override is not None else float((state.get("policy") or {}).get("daily_loss_limit"))
    except (TypeError, ValueError):
        return {"budget_left": None, "committed": 0.0}
    if limit <= 0:
        return {"budget_left": None, "committed": 0.0}
    strict = account_risk_budget_enabled()
    if strict:
        limit = min(limit, HARD_MAX_DAILY_LOSS_USDT)   # yalnız sonlu-değer koruması; gerçek tavan değil
    realized = float(live_daily_metrics(state).get("realized_pnl") or 0)
    reserved, grid_symbols = 0.0, set()
    if live_bot_runners(application):
        owner_id = live_reservation_owner(state, request)
        try:
            info = combined_reserved_risk(application, owner_id, owner=True)
            reserved = float(info.get("worst_loss_usdt") or 0.0)
            grid_symbols = {normalize_symbol(str(item)) for item in info.get("symbols") or []}
        except Exception as exc:  # noqa: BLE001
            if strict:
                raise AccountRiskUnknown("Çalışan Grid riski okunamadı.") from exc
            logger.warning("GRID_RESERVED_RISK_READ_FAILED")
    out: dict[str, Any] = {"budget_left": limit + min(0.0, realized), "committed": reserved}
    if strict:
        if snapshot is None:
            raise AccountRiskUnknown("Hesap anlık görüntüsü olmadan açık pozisyon riski hesaplanamaz.")
        open_risk, detail = open_position_risk_usdt(state, snapshot, grid_symbols)
        out.update({"budget_left": out["budget_left"] - open_risk, "strict": True})
        out["breakdown"] = {"limit": limit, "loss_today": round(max(0.0, -realized), 6), "open_position_risk": open_risk,
                            "grid_risk": round(reserved, 6), "positions": detail}
    return out


def grid_symbol_busy(application: Any, state: dict[str, Any], request: Request | None, symbol: str) -> bool:
    """Bu kullanıcının bu coinde bitmemiş canlı grid'i var mı? Varsa manuel/otomatik emir o coine girmez (aynı pozisyon karışmasın)."""
    runners = live_bot_runners(application)
    if not runners:
        return False
    user_id = current_user_id(request) if request is not None else str(
        ((state.get("live_session_authorization") or {}).get("user_id")) or ((state.get("auto_authorization") or {}).get("user_id")) or "")
    try:
        # owner=True: sahipsiz (çoklu grid öncesi) kayıtlar da sayılır; emin olunamayan durumda engellemek güvenli taraftır.
        return any(bool(r.symbol_busy(normalize_symbol(symbol), user_id, owner=True)) for r in runners)
    except Exception:  # defter okunamazsa güvenli taraf: meşgul say
        logger.warning("GRID_OCCUPANCY_READ_FAILED symbol=%s", symbol)
        return True


@router.get("/grid/live/status")
async def v25_grid_live_status(request: Request, history: int = Query(default=6, ge=1, le=50)) -> dict[str, Any]:
    user = execution_owner(request)
    from . import grid_live
    user_id, owner = grid_actor(user)
    runner = grid_live.runner_for(request.app)
    day = runner.day_summary(user_id, owner=owner, limit=runner.daily_limit_of(request.app.state.v25_execution))
    return {"ok": True, **runner.status_payload(user_id, owner=owner, history=history), "day": day}


@router.post("/grid/live/start", dependencies=[Depends(_release_hedge_first)])
async def v25_grid_live_start(request: Request, body: GridLiveStartRequest) -> dict[str, Any]:
    """Canlı grid (ilk test: en fazla 2 kademe / 10 USDT). Varsayılan KAPALI; her risk kapısı geçilmeden tek emir gitmez.
    Gerçek başlatmada coin ve risk, plan hesabından grid defteri kaydına kadar rezerve edilir (eşzamanlı istekler çift kullanamaz)."""
    execution_owner(request)
    if body.preview:
        return await _grid_live_start(request, body, None)
    state = request.app.state.v25_execution
    owner_id = live_reservation_owner(state, request)
    try:
        if account_reservations.unreconciled(owner_id):
            await reconcile_account_reservations(client_for(request.app, request), state, owner_id)
        token = account_reservations.reserve(owner_id, "GRID", normalize_symbol(body.symbol), ttl=account_reservations.GRID_TTL)
    except account_reservations.ReservationConflict as exc:
        raise HTTPException(503 if exc.kind == "reconcile" else 409, str(exc)) from exc
    except account_reservations.ReservationUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    consumed = False
    try:
        result = await _grid_live_start(request, body, token)
        consumed = account_reservations.consume(token, "GRID_STARTED")
        return result
    finally:
        if not consumed:
            account_reservations.release(token, "GRID_START_ABORTED")


async def _grid_live_start(request: Request, body: GridLiveStartRequest, reservation: str | None) -> dict[str, Any]:
    user = execution_owner(request)
    from . import grid_live, original_v2_live
    application, state = request.app, request.app.state.v25_execution
    runner = grid_live.runner_for(application)
    user_id, owner = grid_actor(user)
    if not body.preview:      # önizleme emir göndermez; kapılar yalnız gerçek başlatmada aranır
        grid_live.require_enabled()
        if body.confirmation.strip().upper() != grid_live.CONFIRM_START:
            raise HTTPException(422, f"Canlı grid için {grid_live.CONFIRM_START} yazın.")
        if body.leverage > grid_live.HIGH_LEVERAGE_ACK_ABOVE and not body.high_leverage_ack:
            raise HTTPException(422, f"{grid_live.HIGH_LEVERAGE_ACK_ABOVE}x üzeri kaldıraç için ek onay gerekli (kısa mesafede likidasyon riski yüksektir).")
        original_v2_live.require_fill_unlocked(state)
        guard_new_entry(getattr(application.state, "maintenance", None))
        if not state.get("recovery_ready", False):
            raise HTTPException(503, "Canlı durum kurtarma tamamlanmadı; grid başlatılmadı.")
        if not is_armed(state):
            raise HTTPException(423, "24 saatlik canlı emir kilidi kapalı veya süresi doldu.")
        if live_execution_blocked(state):
            raise HTTPException(423, "Canlı yürütme kilitli; acil durum veya belirsiz emir uzlaştırması tamamlanmadı.")
        if state.get("real_trading_locked") is not False:
            raise HTTPException(423, "Gerçek işlem kilidi kapalı; grid başlatılmadı.")
        if not readiness_for(application, state, request, None)["ready"]:
            raise HTTPException(423, "Canlı yayın kapıları tamamlanmadı; grid başlatılmadı.")
    symbol = normalize_symbol(body.symbol)
    day_limit = grid_live.LiveGridRunner.daily_limit_of(state)
    if day_limit is not None and runner.day_summary(user_id, owner=owner, limit=day_limit)["reached"]:
        raise HTTPException(409, f"Günlük grid zarar limitine ulaşıldı (-{day_limit:.2f} USDT). Yeni grid yarın (UTC) başlatılabilir; limiti Risk ayarından değiştirebilirsin.")
    if runner.occupying_row(user_id, symbol, owner=owner) is not None:
        raise HTTPException(409, f"{symbol} için zaten bir canlı grid var (çalışıyor ya da müdahale bekliyor).")
    if len(runner.occupying_rows(user_id, owner=owner)) >= grid_live.MAX_GRIDS_PER_USER:
        raise HTTPException(409, f"Aynı anda en fazla {grid_live.MAX_GRIDS_PER_USER} grid çalışabilir. Önce birini durdur.")
    if any(r is not runner and r.symbol_busy(symbol, user_id, owner=owner) for r in live_bot_runners(application)):
        raise HTTPException(409, f"{symbol} için çalışan bir DCA botu var; aynı coinde grid açılmaz.")
    try:
        async with state["lock"]:
            client = client_for(application, request)
            snapshot = await account_snapshot(client)
            if snapshot.get("hedge_mode"):
                raise HTTPException(409, "Canlı hesap One-way / Tek Yön modunda olmalı.")
            validate_live_isolated_snapshot(snapshot, state["policy"])
            verified, occupied, detail = symbol_occupancy_status(snapshot, symbol)
            if not verified or occupied:
                raise HTTPException(409, detail)
            if any(isinstance(p, dict) and live_plan_is_active(p) and normalize_symbol(str(p.get("symbol") or "")) == symbol
                   for p in state.get("plans", {}).values()):
                raise HTTPException(409, f"{symbol} için etkin bir işlem planı var; aynı coinde grid açılmaz.")
            rules = await live_symbol_rules(client, symbol, "LIMIT")
            price = await ticker_price(client, symbol)
            await refresh_account_daily_ledger(client, state)
            positions = [p for p in snapshot.get("positions", []) if isinstance(p, dict)]
            reserved = combined_reserved_risk(application, user_id, owner=owner)
            account_open_risk = grid_start_account_open_risk(state, snapshot, reserved["symbols"])
            position_symbols = {normalize_symbol(str(p.get("symbol") or "")) for p in positions}
            common = dict(
                lower=body.lower, upper=body.upper, count=body.count, margin_usdt=body.margin_usdt, leverage=body.leverage,
                price=float(price), rules=rules, policy=state["policy"],
                realized_pnl_today=float(live_daily_metrics(state).get("realized_pnl") or 0),
                existing_exposure=sum(position_notional_usdt(p) for p in positions), open_positions=len(positions),
                reserved_worst_loss=reserved["worst_loss_usdt"] + account_open_risk + account_reservations.others_worst_loss(live_reservation_owner(state, request), exclude=reservation), reserved_pending_notional=reserved["pending_entry_notional_usdt"],
                reserved_symbols=len([s for s in reserved["symbols"] if s not in position_symbols]))
            if body.direction == "NEUTRAL":
                if body.stop_upper is None:
                    raise grid_live.LiveGridError("Nötr grid için üst stop gerekli.")
                plan = grid_live.prepare_live_neutral_grid(stop_lower=body.stop, stop_upper=body.stop_upper, **common)
            else:
                plan = grid_live.prepare_live_grid(direction=body.direction, stop=body.stop, recycle=body.recycle, **common)
            if reservation:
                account_reservations.update(reservation, float(plan.get("worst_loss_usdt") or 0.0))
            grid_live.apply_protection(plan, body.take_profit_usdt, body.loss_limit_usdt, profit_lock_usdt=body.profit_lock_usdt, close_on_target=body.close_on_target)
            if float(snapshot.get("available_balance") or 0) < plan["total_margin_usdt"]:
                raise HTTPException(409, "Kullanılabilir bakiye grid marjininden düşük.")
            if body.preview:
                return {"ok": True, "preview": True, "plan": plan, "available_balance": float(snapshot.get("available_balance") or 0)}
            if await set_live_isolated_margin(client, symbol) != "ISOLATED":
                raise HTTPException(409, "Isolated marjin uygulanamadı; grid başlatılmadı.")
            audit = await apply_live_verified_leverage(client, symbol, plan["leverage"], expected_margin_type="ISOLATED")
            if float(audit.get("applied_leverage") or 0) != float(plan["leverage"]):
                raise HTTPException(409, "Borsa kaldıracı doğrulanamadı; grid başlatılmadı.")
    except grid_live.LiveGridError as exc:
        raise grid_live.http_error(exc) from exc
    except (LiveExchangeError, BinanceDemoError) as exc:
        raise safe_exchange_error(exc) from exc
    try:
        result = await runner.start(application, state, grid_live.build_adapter(application, request), plan, symbol, user_id=user_id, owner=owner)
    except grid_live.LiveGridError as exc:
        raise grid_live.http_error(exc) from exc
    add_event(state, "LIVE_GRID_ACCEPTED", f"{symbol} canlı grid kabul edildi.", actor=user["id"], symbol=symbol)
    persist_state(state)
    return {"ok": True, "plan": plan, **result}


@router.post("/grid/live/stop")
async def v25_grid_live_stop(request: Request, grid_id: str | None = Query(default=None, max_length=40)) -> dict[str, Any]:
    """Yeni giriş yok, bekleyen girişler iptal; açık pozisyon stop ve hedefleriyle kalır. Bayrak kapalı olsa da çalışır."""
    user = execution_owner(request)
    from . import grid_live
    user_id, owner = grid_actor(user)
    try:
        result = await grid_live.runner_for(request.app).pause(request.app.state.v25_execution, grid_live.build_adapter(request.app, request),
                                                               user_id=user_id, grid_id=grid_id, owner=owner)
    except grid_live.LiveGridError as exc:
        raise grid_live.http_error(exc) from exc
    return {"ok": True, **result}


@router.post("/grid/live/emergency")
async def v25_grid_live_emergency(request: Request, grid_id: str | None = Query(default=None, max_length=40)) -> dict[str, Any]:
    """Grid ACİL DURDUR: girişleri iptal, piyasadan kapat, borsadan doğrula. Doğrulanamazsa stoplara dokunulmaz. Bayrak kapalı olsa da çalışır."""
    user = execution_owner(request)
    from . import grid_live
    user_id, owner = grid_actor(user)
    try:
        result = await grid_live.runner_for(request.app).emergency(request.app, request.app.state.v25_execution,
                                                                   grid_live.build_adapter(request.app, request), user_id=user_id,
                                                                   grid_id=grid_id, owner=owner)
    except grid_live.LiveGridError as exc:
        raise grid_live.http_error(exc) from exc
    return {"ok": True, **result}


@router.post("/grid/live/resume")
async def v25_grid_live_resume(request: Request, grid_id: str | None = Query(default=None, max_length=40)) -> dict[str, Any]:
    """Sunucu yeniden başladıktan sonra grid döngüsünü devam ettirir (borsadaki stoplar zaten yerinde kalır)."""
    user = execution_owner(request)
    from . import grid_live
    grid_live.require_enabled()
    user_id, owner = grid_actor(user)
    try:
        state = request.app.state.v25_execution
        # ARM dolduğu için duraklatılmış grid'lerin girişleri yalnız canlı giriş yetkisi yeniden açıkken açılır;
        # yetki yoksa yalnız koruma döngüsü sürdürülür (grid duraklatılmış kalır).
        reopen = bool(is_armed(state) and not live_execution_blocked(state) and state.get("real_trading_locked") is False)
        price_client = client_for(request.app, request)

        async def price_lookup(symbol: str) -> float:
            return float(await ticker_price(price_client, symbol))

        result = await grid_live.runner_for(request.app).resume(request.app, state,
                                                                grid_live.build_adapter(request.app, request), user_id=user_id,
                                                                grid_id=grid_id, owner=owner, reopen=reopen, price_lookup=price_lookup)
    except grid_live.LiveGridError as exc:
        raise grid_live.http_error(exc) from exc
    return {"ok": True, **result}


class DcaLiveStartRequest(BaseModel):
    symbol: str = Field(min_length=3, max_length=20)
    direction: Literal["LONG", "SHORT"]
    base_margin_usdt: float = Field(gt=0)
    safety_orders: int = Field(ge=1, le=5)
    step_pct: float = Field(gt=0)
    volume_multiplier: float = Field(ge=1, le=2)
    take_profit_pct: float = Field(gt=0)
    stop_gap_pct: float = Field(gt=0)
    leverage: int = Field(ge=1, le=125)
    recycle: bool = False          # True: kâr hedefi dolunca yeni tur (her tur risk kapılarından yeniden geçer)
    smart_entry: bool = False      # True: yalnız Kais analizi yönle uyumluysa başlar (sunucu bayrağı gerekir)
    trailing_pct: float = Field(default=0.0, ge=0, le=20)   # >0: takip eden hedef (sunucu bayrağı gerekir)
    preview: bool = False
    confirmation: str = ""


def dca_plan_kwargs(params: dict[str, Any]) -> dict[str, Any]:
    return {key: params[key] for key in ("base_margin_usdt", "safety_orders", "step_pct", "volume_multiplier", "take_profit_pct",
                                         "stop_gap_pct", "leverage")}


async def dca_live_inputs(application: Any, state: dict[str, Any], request: Request | None, client: Any, runner: Any, symbol: str,
                          user_id: str, owner: bool, *, reservation: str | None = None, exclude: str | None = None) -> tuple[dict[str, Any], dict[str, Any]]:
    """Canlı DCA plan girdileri (başlatma ve yeni tur aynı hesabı kullanır): güncel fiyat ve borsa kuralları, bugünkü gerçekleşen zarar,
    açık pozisyon/ayrılmış risk (Grid + DCA toplamı). Dönüş: (prepare_dca_plan kwargs, hesap anlık görüntüsü)."""
    snapshot = await account_snapshot(client)
    if snapshot.get("hedge_mode"):
        raise HTTPException(409, "Canlı hesap One-way / Tek Yön modunda olmalı.")
    validate_live_isolated_snapshot(snapshot, state["policy"])
    rules = await live_symbol_rules(client, symbol, "LIMIT")
    price = await ticker_price(client, symbol)
    await refresh_account_daily_ledger(client, state)
    positions = [p for p in snapshot.get("positions", []) if isinstance(p, dict)]
    reserved = combined_reserved_risk(application, user_id, owner=owner, exclude=exclude)
    account_open_risk = grid_start_account_open_risk(state, snapshot, reserved["symbols"])
    position_symbols = {normalize_symbol(str(p.get("symbol") or "")) for p in positions}
    others = account_reservations.others_worst_loss(live_reservation_owner(state, request), exclude=reservation)
    kwargs = dict(
        price=float(price), rules=rules, policy=state["policy"], realized_pnl_today=float(live_daily_metrics(state).get("realized_pnl") or 0),
        existing_exposure=sum(position_notional_usdt(p) for p in positions), open_positions=len(positions),
        reserved_worst_loss=reserved["worst_loss_usdt"] + account_open_risk + others,
        reserved_pending_notional=reserved["pending_entry_notional_usdt"],
        reserved_symbols=len([s for s in reserved["symbols"] if s not in position_symbols]))
    return kwargs, snapshot


def attach_dca_extras(plan: dict[str, Any], params: dict[str, Any], rules: dict[str, Any]) -> dict[str, Any]:
    plan["tick"] = float(rules["tick"])
    plan["params"] = dict(params)
    return plan


def dca_live_cycle_planner(application: Any, runner: Any) -> Any:
    """Yeni tur için çalıştırıcıya verilen planlayıcı: güncel fiyat/kural/risk ile baştan hesaplar; kapılardan geçmezse hata fırlatır.
    Borsa istemcisi botun kendi bağdaştırıcısından alınır (istek içinde de açılış kurtarmasında da aynı yol). Rezerve risk geniş (owner=True) sayılır."""
    from . import dca_live
    from .dca_engine.plan import prepare_dca_plan

    async def planner(engine: Any, state: dict[str, Any]) -> dict[str, Any]:
        params = (engine.spec.meta or {}).get("params") or {}
        adapter = runner._adapters.get(engine.gid)
        if not params or adapter is None:
            raise HTTPException(409, "Bot parametreleri ya da borsa bağlantısı hazır değil.")
        user_id = str(runner.store.grid(engine.gid)["user_id"] or "")
        async with state["lock"]:
            kwargs, snapshot = await dca_live_inputs(application, state, None, adapter.client, runner, engine.sym, user_id, True, exclude=engine.gid)
            plan = prepare_dca_plan(direction=engine.spec.side, recycle=True, trailing_pct=float(params.get("trailing_pct") or 0.0),
                                    **dca_plan_kwargs(params), **kwargs)
            dca_live.check_live_margin(plan)
            if float(snapshot.get("available_balance") or 0) < plan["total_margin_usdt"]:
                raise HTTPException(409, "Kullanılabilir bakiye yeni tur marjininden düşük.")
            return attach_dca_extras(plan, params, kwargs["rules"])
    return planner


@router.get("/dca/live/status")
async def v25_dca_live_status(request: Request, history: int = Query(default=6, ge=1, le=50)) -> dict[str, Any]:
    user = execution_owner(request)
    from . import dca_live
    user_id, owner = grid_actor(user)
    runner = dca_live.runner_for(request.app)
    day = runner.day_summary(user_id, owner=owner, limit=runner.daily_limit_of(request.app.state.v25_execution))
    from .dca_engine import plan as dca_plan
    return {"ok": True, **runner.status_payload(user_id, owner=owner, history=history), "day": day, "enabled": dca_live.live_enabled(),
            "dca_limits": dca_plan.limits_payload(), "live_max_margin_usdt": dca_live.live_max_margin_usdt(),
            "smart_entry_enabled": dca_live.smart_entry_enabled(), "trailing_enabled": dca_live.trailing_enabled(),
            "risk_limits": {"max_loss_per_trade": float((state_policy := sanitize_execution_policy(request.app.state.v25_execution.get("policy") or {})).get("max_loss_per_trade") or 0),
                            "daily_loss_limit": float(state_policy.get("daily_loss_limit") or 0),
                            "max_total_exposure_usdt": float(state_policy.get("max_total_exposure_usdt") or 0)}}


@router.post("/dca/live/start", dependencies=[Depends(_release_hedge_first)])
async def v25_dca_live_start(request: Request, body: DcaLiveStartRequest) -> dict[str, Any]:
    """Canlı DCA botu. Varsayılan AÇIK (KAISTRADE_DCA_LIVE=0 ile kapanır); ilk testte toplam marjin sınırlıdır. Grid ile aynı kapılar + rezervasyon."""
    execution_owner(request)
    if body.preview:
        return await _dca_live_start(request, body, None)
    state = request.app.state.v25_execution
    owner_id = live_reservation_owner(state, request)
    try:
        if account_reservations.unreconciled(owner_id):
            await reconcile_account_reservations(client_for(request.app, request), state, owner_id)
        token = account_reservations.reserve(owner_id, "GRID", normalize_symbol(body.symbol), ttl=account_reservations.GRID_TTL)
    except account_reservations.ReservationConflict as exc:
        raise HTTPException(503 if exc.kind == "reconcile" else 409, str(exc)) from exc
    except account_reservations.ReservationUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    consumed = False
    try:
        result = await _dca_live_start(request, body, token)
        consumed = account_reservations.consume(token, "GRID_STARTED")
        return result
    finally:
        if not consumed:
            account_reservations.release(token, "GRID_START_ABORTED")


async def _dca_live_start(request: Request, body: DcaLiveStartRequest, reservation: str | None) -> dict[str, Any]:
    user = execution_owner(request)
    from . import dca_live, original_v2_live
    from .dca_engine.plan import DcaPlanError, prepare_dca_plan
    application, state = request.app, request.app.state.v25_execution
    runner = dca_live.runner_for(application)
    user_id, owner = grid_actor(user)
    if not body.preview:
        dca_live.require_enabled()
        if body.confirmation.strip().upper() != dca_live.CONFIRM_START:
            raise HTTPException(422, f"Canlı DCA için {dca_live.CONFIRM_START} yazın.")
        original_v2_live.require_fill_unlocked(state)
        guard_new_entry(getattr(application.state, "maintenance", None))
        if not state.get("recovery_ready", False):
            raise HTTPException(503, "Canlı durum kurtarma tamamlanmadı; DCA başlatılmadı.")
        if not is_armed(state):
            raise HTTPException(423, "24 saatlik canlı emir kilidi kapalı veya süresi doldu.")
        if live_execution_blocked(state):
            raise HTTPException(423, "Canlı yürütme kilitli; acil durum veya belirsiz emir uzlaştırması tamamlanmadı.")
        if state.get("real_trading_locked") is not False:
            raise HTTPException(423, "Gerçek işlem kilidi kapalı; DCA başlatılmadı.")
        if not readiness_for(application, state, request, None)["ready"]:
            raise HTTPException(423, "Canlı yayın kapıları tamamlanmadı; DCA başlatılmadı.")
    symbol = normalize_symbol(body.symbol)
    day_limit = dca_live.DcaRunner.daily_limit_of(state)
    if day_limit is not None and runner.day_summary(user_id, owner=owner, limit=day_limit)["reached"]:
        raise HTTPException(409, f"Günlük zarar limitine ulaşıldı (-{day_limit:.2f} USDT). Yeni bot yarın (UTC) başlatılabilir.")
    if any(r.symbol_busy(symbol, user_id, owner=owner) for r in live_bot_runners(application)):
        raise HTTPException(409, f"{symbol} için zaten çalışan bir bot (Grid/DCA) var.")
    if len(runner.occupying_rows(user_id, owner=owner)) >= dca_live.MAX_BOTS_PER_USER:
        raise HTTPException(409, f"Aynı anda en fazla {dca_live.MAX_BOTS_PER_USER} DCA botu çalışabilir. Önce birini durdur.")
    dca_live.require_options(body)
    params = dca_live.plan_params(body)
    gate = None
    if body.smart_entry:
        from .dca_engine import entry_gate
        gate_ok, gate_why = await entry_gate.check(symbol, body.direction)
        gate = {"ok": gate_ok, "reason": gate_why}
        if not gate_ok and not body.preview:
            raise HTTPException(409, f"Şu an uygun değil: {gate_why}. Uygun olunca yeniden dene.")
    try:
        async with state["lock"]:
            client = client_for(application, request)
            kwargs, snapshot = await dca_live_inputs(application, state, request, client, runner, symbol, user_id, owner, reservation=reservation)
            verified, occupied, detail = symbol_occupancy_status(snapshot, symbol)
            if not verified or occupied:
                raise HTTPException(409, detail)
            if any(isinstance(p, dict) and live_plan_is_active(p) and normalize_symbol(str(p.get("symbol") or "")) == symbol
                   for p in state.get("plans", {}).values()):
                raise HTTPException(409, f"{symbol} için etkin bir işlem planı var; aynı coinde DCA açılmaz.")
            plan = prepare_dca_plan(direction=body.direction, recycle=body.recycle, trailing_pct=float(params.get("trailing_pct") or 0.0),
                                    **dca_plan_kwargs(params), **kwargs)
            dca_live.check_live_margin(plan)
            attach_dca_extras(plan, params, kwargs["rules"])
            if reservation:
                account_reservations.update(reservation, float(plan.get("worst_loss_usdt") or 0.0))
            if float(snapshot.get("available_balance") or 0) < plan["total_margin_usdt"]:
                raise HTTPException(409, "Kullanılabilir bakiye DCA marjininden düşük.")
            if body.preview:
                return {"ok": True, "preview": True, "plan": plan, "available_balance": float(snapshot.get("available_balance") or 0), "entry_gate": gate}
            if await set_live_isolated_margin(client, symbol) != "ISOLATED":
                raise HTTPException(409, "Isolated marjin uygulanamadı; DCA başlatılmadı.")
            audit = await apply_live_verified_leverage(client, symbol, plan["leverage"], expected_margin_type="ISOLATED")
            if float(audit.get("applied_leverage") or 0) != float(plan["leverage"]):
                raise HTTPException(409, "Borsa kaldıracı doğrulanamadı; DCA başlatılmadı.")
    except (grid_live_error_types()) as exc:
        raise _dca_http_error(exc) from exc
    except (LiveExchangeError, BinanceDemoError) as exc:
        raise safe_exchange_error(exc) from exc
    runner.cycle_planner = dca_live_cycle_planner(application, runner)
    try:
        result = await runner.start(application, state, grid_live_adapter(application, request), plan, symbol, user_id=user_id, owner=owner)
    except grid_live_error_types() as exc:
        raise _dca_http_error(exc) from exc
    add_event(state, "LIVE_GRID_ACCEPTED", f"{symbol} canlı DCA botu kabul edildi.", actor=user["id"], symbol=symbol)
    persist_state(state)
    return {"ok": True, "plan": plan, **result}


def grid_live_error_types() -> tuple[type[Exception], ...]:
    from . import grid_live
    from .dca_engine.plan import DcaPlanError
    return (grid_live.LiveGridError, DcaPlanError)


def grid_live_adapter(application: Any, request: Request) -> Any:
    from . import grid_live
    return grid_live.build_adapter(application, request)


def _dca_http_error(exc: Exception) -> HTTPException:
    return HTTPException(getattr(exc, "status", 422), str(exc))


@router.post("/dca/live/stop")
async def v25_dca_live_stop(request: Request, grid_id: str | None = Query(default=None, max_length=40)) -> dict[str, Any]:
    """Yeni giriş yok, bekleyen girişler iptal; açık pozisyon stop ve hedefle kalır. Bayrak kapalı olsa da çalışır."""
    user = execution_owner(request)
    from . import dca_live, grid_live
    user_id, owner = grid_actor(user)
    try:
        result = await dca_live.runner_for(request.app).pause(request.app.state.v25_execution, grid_live.build_adapter(request.app, request),
                                                              user_id=user_id, grid_id=grid_id, owner=owner)
    except grid_live.LiveGridError as exc:
        raise grid_live.http_error(exc) from exc
    return {"ok": True, **result}


@router.post("/dca/live/emergency")
async def v25_dca_live_emergency(request: Request, grid_id: str | None = Query(default=None, max_length=40)) -> dict[str, Any]:
    """DCA ACİL DURDUR: girişleri iptal, piyasadan kapat, borsadan doğrula. Bayrak kapalı olsa da çalışır."""
    user = execution_owner(request)
    from . import dca_live, grid_live
    user_id, owner = grid_actor(user)
    try:
        result = await dca_live.runner_for(request.app).emergency(request.app, request.app.state.v25_execution,
                                                                  grid_live.build_adapter(request.app, request), user_id=user_id,
                                                                  grid_id=grid_id, owner=owner)
    except grid_live.LiveGridError as exc:
        raise grid_live.http_error(exc) from exc
    return {"ok": True, **result}


@router.post("/dca/live/resume")
async def v25_dca_live_resume(request: Request, grid_id: str | None = Query(default=None, max_length=40)) -> dict[str, Any]:
    """Sunucu yeniden başladıktan ya da ARM dolduktan sonra botu devam ettirir (borsadaki stoplar zaten yerinde kalır)."""
    user = execution_owner(request)
    from . import dca_live, grid_live
    dca_live.require_enabled()
    user_id, owner = grid_actor(user)
    try:
        state = request.app.state.v25_execution
        reopen = bool(is_armed(state) and not live_execution_blocked(state) and state.get("real_trading_locked") is False)
        price_client = client_for(request.app, request)

        async def price_lookup(symbol: str) -> float:
            return float(await ticker_price(price_client, symbol))

        runner = dca_live.runner_for(request.app)
        runner.cycle_planner = dca_live_cycle_planner(request.app, runner)
        result = await runner.resume(request.app, state, grid_live.build_adapter(request.app, request), user_id=user_id,
                                     grid_id=grid_id, owner=owner, reopen=reopen, price_lookup=price_lookup)
    except grid_live.LiveGridError as exc:
        raise grid_live.http_error(exc) from exc
    return {"ok": True, **result}


_PREVIEW_CACHE: dict[tuple[str, ...], tuple[float, Any]] = {}
_PREVIEW_TTL_SECONDS = 300.0


async def _preview_cached(key: tuple[str, ...], loader: Callable[[], Any]) -> Any:
    now = time.monotonic()
    hit = _PREVIEW_CACHE.get(key)
    if hit and hit[0] > now:
        return hit[1]
    value = await loader()
    if len(_PREVIEW_CACHE) > 512:
        _PREVIEW_CACHE.clear()
    _PREVIEW_CACHE[key] = (now + _PREVIEW_TTL_SECONDS, value)
    return value


@router.post("/ticket/preview")
async def v25_ticket_preview(request: Request, body: ManualPreviewRequest) -> dict[str, Any]:
    """Manuel emir ön hesabı (her iki yön): pozisyon büyüklüğü, tasfiye, komisyon, stopta kayıp, hedefte kazanç, R:R ve
    emri engelleyecek durumlar. Hiçbir emir göndermez; borsadan yalnız okuma yapar."""
    owner = execution_owner(request)
    state = request.app.state.v25_execution
    symbol = normalize_symbol(body.symbol)
    policy = sanitize_execution_policy(state.get("policy") or {})
    notes: list[str] = []
    public = public_client_for(request.app)
    try:
        rules = await _preview_cached(("rules", symbol, body.order_type), lambda: live_symbol_rules(public, symbol, body.order_type))
    except LiveExchangeError as exc:
        raise safe_exchange_error(exc) from exc
    bid = ask = None
    if body.order_type == "MARKET":
        try:
            book = await public.public_get("/fapi/v1/ticker/bookTicker", {"symbol": symbol})
            bid, ask = Decimal(str(book.get("bidPrice") or "0")), Decimal(str(book.get("askPrice") or "0"))
        except (LiveExchangeError, TypeError, ValueError, ArithmeticError):
            notes.append("book_unavailable")
    funding_rate: Decimal | None = None
    try:
        premium = await _preview_cached(("funding", symbol), lambda: public.public_get("/fapi/v1/premiumIndex", {"symbol": symbol}))
        rate = Decimal(str((premium or {}).get("lastFundingRate")))
        if rate.is_finite() and abs(rate) < Decimal("0.05"):
            funding_rate = rate
    except (LiveExchangeError, TypeError, ValueError, ArithmeticError):
        notes.append("funding_unavailable")
    fee_rate = Decimal(str(policy["fee_bps_per_side"])) / Decimal(10_000)
    brackets = None
    try:
        client = client_for(request.app, request)
        account_key = str(owner.get("id") or "")
        brackets = await _preview_cached(("brackets", account_key, symbol), lambda: client.signed("GET", "/fapi/v1/leverageBracket", {"symbol": symbol}))
        commission = await _preview_cached(("commission", account_key, symbol), lambda: client.signed("GET", "/fapi/v1/commissionRate", {"symbol": symbol}))
        taker = Decimal(str((commission or {}).get("takerCommissionRate") or "0"))
        if 0 < taker < Decimal("0.01"):
            fee_rate = taker
        else:
            notes.append("fee_from_policy")
    except (LiveExchangeError, HTTPException, TypeError, ValueError, ArithmeticError):
        notes.append("account_data_unavailable")
    available = (state.get("snapshot") or {}).get("available_balance")
    try:
        available_value = Decimal(str(available)) if available is not None else None
    except ArithmeticError:
        available_value = None
    try:
        preview = manual_ticket_preview(
            symbol=symbol, order_type=body.order_type, bid=bid, ask=ask, limit_price=body.limit_price,
            reference_price=body.reference_price, margin_usdt=body.margin_usdt, leverage=body.leverage,
            stop_pct=body.stop_pct, tp_pcts=body.tp_pcts, tp_split=body.tp_split, max_slippage_pct=body.max_slippage_pct,
            exit_slippage_bps=policy["slippage_bps_per_side"], taker_fee_rate=fee_rate, rules=rules, brackets=brackets,
            liquidation_buffer_pct=policy["liquidation_buffer_pct"], available_balance=available_value,
            funding_rate=funding_rate,
        )
    except (ValueError, ArithmeticError) as exc:
        raise HTTPException(422, f"Ön hesap yapılamadı: {exc}") from exc
    return {"ok": True, **preview, "notes": notes}


@router.post("/risk/preview")
async def v25_risk_preview(request: Request, body: RiskPreviewRequest) -> dict[str, Any]:
    execution_owner(request)
    state = request.app.state.v25_execution
    policy = sanitize_execution_policy({
        **state["policy"],
        "max_margin_per_trade": body.margin_usdt,
        "max_leverage": body.leverage,
    })
    try:
        risk = risk_sized_order(body.entry, body.stop_loss, policy, atr=body.atr, manual=body.manual)
    except ValueError as exc:
        raise HTTPException(422, f"Risk preview reddedildi: {exc}") from exc
    return {
        "ok": True,
        "orders_created": False,
        "entry": risk["entry"],
        "stop": risk["stop"],
        "stop_distance_pct": risk["stop_distance_pct"],
        "max_stop_distance_pct": risk["max_stop_distance_pct"],
        "leverage": risk["leverage"],
        "notional_usdt": risk["notional_usdt"],
        "margin_usdt": risk["margin_usdt"],
        "estimated_stop_loss_usdt": risk["estimated_stop_loss_usdt"],
        "capped": risk["capped"],
        "atr": risk["atr"],
    }


async def build_external_position_candidate(
    client: BinanceLiveClient,
    symbol: str,
) -> dict[str, Any]:
    started_at = time.monotonic()

    position_payload = await client.signed(
        "GET",
        "/fapi/v3/positionRisk",
        {"symbol": symbol},
    )
    open_algo_payload = await client.signed(
        "GET",
        "/fapi/v1/openAlgoOrders",
        {"symbol": symbol},
    )
    symbol_config_payload = await client.signed(
        "GET",
        "/fapi/v1/symbolConfig",
        {"symbol": symbol},
    )
    exchange_info = await client.public_get("/fapi/v1/exchangeInfo")

    symbol_config = next(
        (
            row for row in response_rows(symbol_config_payload)
            if isinstance(row, dict)
            and str(row.get("symbol") or "").upper() == symbol
        ),
        None,
    )
    if symbol_config is None:
        raise HTTPException(422, f"{symbol} için Binance symbolConfig bulunamadı.")
    try:
        leverage = int(symbol_config.get("leverage"))
    except (TypeError, ValueError):
        raise HTTPException(422, f"{symbol} için Binance symbolConfig leverage değeri geçersiz.") from None
    if leverage < 1:
        raise HTTPException(422, f"{symbol} için Binance symbolConfig leverage değeri geçersiz.")
    margin_type = str(symbol_config.get("marginType") or "").strip().lower()
    if margin_type not in {"isolated", "crossed"}:
        raise HTTPException(422, f"{symbol} için Binance symbolConfig marginType değeri geçersiz.")

    elapsed_seconds = time.monotonic() - started_at
    warnings: list[str] = []
    if elapsed_seconds > 2.0:
        warnings.append("STALE_SNAPSHOT")

    positions = [
        row for row in response_rows(position_payload)
        if isinstance(row, dict)
        and str(row.get("symbol") or "").upper() == symbol
        and Decimal(str(row.get("positionAmt") or "0")) != 0
    ]
    if not positions:
        raise HTTPException(404, "NO_POSITION")
    if len(positions) > 1:
        raise HTTPException(422, "AMBIGUOUS_POSITION")

    position = positions[0]
    try:
        position_amount = Decimal(str(position.get("positionAmt")))
        position_quantity = abs(position_amount)
    except (TypeError, ValueError, ArithmeticError) as exc:
        raise HTTPException(422, "NO_POSITION") from exc

    direction = "LONG" if position_amount > 0 else "SHORT"
    exchange_symbol = next(
        (
            row for row in exchange_info.get("symbols", [])
            if isinstance(row, dict) and str(row.get("symbol") or "").upper() == symbol
        ),
        None,
    )
    if not exchange_symbol:
        raise HTTPException(422, f"{symbol} exchangeInfo içinde bulunamadı.")
    filters = {
        item.get("filterType"): item
        for item in exchange_symbol.get("filters", [])
        if isinstance(item, dict)
    }
    lot_filter = filters.get("LOT_SIZE") or {}
    step_size = lot_filter.get("stepSize")
    if step_size is None:
        raise HTTPException(422, f"{symbol} için LOT_SIZE stepSize bulunamadı.")

    normalized_open_algo_orders = []
    for item in response_rows(open_algo_payload):
        if not isinstance(item, dict):
            continue
        raw_algo_id = item.get("algoId")
        try:
            algo_id = int(raw_algo_id) if raw_algo_id is not None else None
        except (TypeError, ValueError, ArithmeticError):
            algo_id = None
        normalized_open_algo_orders.append({
            "symbol": item.get("symbol"),
            "algo_id": algo_id,
            "client_algo_id": item.get("clientAlgoId"),
            "side": item.get("side"),
            "type": item.get("orderType", item.get("type")),
            "status": item.get("algoStatus", item.get("status")),
            "trigger_price": item.get("triggerPrice", item.get("stopPrice")),
            "quantity": item.get("quantity", item.get("origQty", 0)) or 0,
            "position_side": item.get("positionSide", "BOTH"),
            "close_position": str(item.get("closePosition", "false")).lower() == "true",
        })

    candidates = find_candidate_protection_orders(
        symbol=symbol,
        position_side=direction,
        position_qty=position_quantity,
        open_algo_orders=normalized_open_algo_orders,
        step_size=step_size,
    )
    stop_candidates = candidates["stop_loss_candidates"]
    target_candidates = candidates["target_candidates"]
    matched = candidates["matched"]
    unmatched = candidates["unmatched"]
    close_all_targets = [
        order for order in target_candidates
        if order.get("close_position") is True
    ]
    partial_targets = [
        order for order in target_candidates
        if order.get("close_position") is not True
    ]

    if not stop_candidates:
        warnings.append("NO_PROTECTION_ORDERS")
    if not target_candidates:
        warnings.append("NO_TARGET_ORDERS")
    if len(stop_candidates) > 1:
        warnings.append("AMBIGUOUS_STOP")
    target_prices = [protection_trigger_price(order) for order in target_candidates]
    if len(target_prices) != len(set(target_prices)):
        warnings.append("AMBIGUOUS_TARGET")
    if len(close_all_targets) > 1 and "AMBIGUOUS_TARGET" not in warnings:
        warnings.append("AMBIGUOUS_TARGET")

    partial_target_quantity = sum(
        (Decimal(str(order.get("quantity"))) for order in partial_targets),
        Decimal("0"),
    )
    quantity_tolerance = Decimal(str(step_size))
    if partial_target_quantity - position_quantity > quantity_tolerance:
        warnings.append("TARGET_QUANTITY_EXCEEDS_POSITION")
    elif not close_all_targets and position_quantity - partial_target_quantity > quantity_tolerance:
        warnings.append("INSUFFICIENT_TARGET_COVERAGE")

    if any(
        "UNSUPPORTED_PARTIAL_STOP" in item.get("reasons", [])
        for item in unmatched
        if isinstance(item, dict)
    ):
        warnings.append("UNSUPPORTED_PARTIAL_STOP")
    if unmatched:
        warnings.append("PARTIAL_MATCH")

    candidate_plan: dict[str, Any] | None = None
    if (
        stop_candidates
        and len(stop_candidates) == 1
        and target_candidates
        and len(target_candidates) >= 1
        and "AMBIGUOUS_STOP" not in warnings
        and "AMBIGUOUS_TARGET" not in warnings
        and "UNSUPPORTED_PARTIAL_STOP" not in warnings
        and "INSUFFICIENT_TARGET_COVERAGE" not in warnings
        and "TARGET_QUANTITY_EXCEEDS_POSITION" not in warnings
    ):
        target_coverage = (
            "PARTIAL_PLUS_CLOSE_ALL"
            if close_all_targets
            else "FULL_PARTIAL"
        )
        candidate_plan = {
            "symbol": symbol,
            "direction": direction,
            "quantity": str(position_quantity),
            "entry_price": str(position.get("entryPrice")),
            "stop_loss": {
                "price": str(protection_trigger_price(stop_candidates[0])),
                "close_position": stop_candidates[0].get("close_position") is True,
                "quantity": None if stop_candidates[0].get("close_position") is True else str(stop_candidates[0].get("quantity")),
                "algo_id": stop_candidates[0]["algo_id"],
            },
            "targets": [
                {
                    "price": str(protection_trigger_price(order)),
                    "close_position": order.get("close_position") is True,
                    "quantity": None if order.get("close_position") is True else str(order.get("quantity")),
                    "algo_id": order["algo_id"],
                }
                for order in target_candidates
            ],
            "protection_ids": [order["algo_id"] for order in matched],
            "protection_schema": (
                "PARTIAL_TARGETS_WITH_CLOSE_ALL_V1"
                if close_all_targets
                else "PARTIAL_TARGETS_FULL_COVERAGE_V1"
            ),
            "target_coverage": target_coverage,
            "leverage": leverage,
            "margin_type": margin_type,
            "provenance_state": "ADOPTED_EXTERNAL",
            "source": "external_adoption",
        }

    confirm_token = None
    if candidate_plan is not None:
        confirm_token = compute_adoption_confirm_token(candidate_plan)

    return {
        "would_create_plan": candidate_plan is not None,
        "candidate_plan": candidate_plan,
        "confirm_token": confirm_token,
        "matched_protection_orders": matched,
        "unmatched_protection_orders": unmatched,
        "warnings": warnings,
        "state_mutation": False,
    }


@router.post("/adopt-external-position/preview")
async def v25_adopt_external_position_preview(
    request: Request,
    body: AdoptExternalPositionPreviewRequest,
) -> dict[str, Any]:
    execution_owner(request)
    symbol = normalize_symbol(body.symbol)
    client = client_for(request.app, request)
    try:
        return await build_external_position_candidate(client, symbol)
    except (LiveExchangeError, BinanceDemoError) as exc:
        raise safe_exchange_error(exc) from exc


@router.post("/adopt-external-position")
async def v25_adopt_external_position(
    request: Request,
    body: AdoptExternalPositionRequest,
) -> dict[str, Any]:
    user = execution_owner(request)
    state = request.app.state.v25_execution
    await state["lock"].acquire()
    try:
        if state.get("recovery_loaded") is not True:
            raise HTTPException(503, "Canlı durum recovery tamamlanmadı.")
        if os.getenv("DATABASE_URL", "").strip() and getattr(request.app.state, "db_pool", None) is None:
            raise HTTPException(503, "PostgreSQL persistence hazır değil.")
        if state.get("recovery_ready") is not True:
            raise HTTPException(503, "Canlı durum persistence recovery için hazır değil.")
        if state.get("reconciliation_required"):
            raise HTTPException(423, "Önce canlı hesap reconciliation tamamlanmalı.")

        symbol = normalize_symbol(body.symbol)
        active_plans = [
            plan for plan in state.get("plans", {}).values()
            if isinstance(plan, dict)
            and str(plan.get("symbol") or "").upper() == symbol
            and live_plan_is_active(plan)
        ]
        if active_plans:
            existing = active_plans[0]
            if existing.get("source") == "external_adoption":
                raise HTTPException(409, "ALREADY_ADOPTED")
            raise HTTPException(409, "PLAN_EXISTS")

        client = client_for(request.app, request)
        candidate = await build_external_position_candidate(client, symbol)
        candidate_plan = candidate.get("candidate_plan")
        if candidate.get("would_create_plan") is not True or not isinstance(candidate_plan, dict):
            raise HTTPException(
                422,
                detail={
                    "code": "ADOPTION_CANDIDATE_INVALID",
                    "warnings": candidate.get("warnings", []),
                    "matched_protection_orders": candidate.get("matched_protection_orders", []),
                    "unmatched_protection_orders": candidate.get("unmatched_protection_orders", []),
                },
            )

        confirm_token = compute_adoption_confirm_token(candidate_plan)
        if body.confirm_token != confirm_token:
            raise HTTPException(409, "TOKEN_MISMATCH")

        plan_id = uuid.uuid4().hex[:16]
        intent_id = f"external-adoption-{plan_id}"
        stop_loss = candidate_plan["stop_loss"]
        targets = candidate_plan["targets"]
        plan = {
            "id": plan_id,
            "intent_id": intent_id,
            "symbol": candidate_plan["symbol"],
            "direction": candidate_plan["direction"],
            "order_type": "EXTERNAL",
            "initial_risk_usdt": None,
            "r_multiple": None,
            "entry_price": candidate_plan["entry_price"],
            "quantity": candidate_plan["quantity"],
            "margin_usdt": None,
            "notional_usdt": None,
            "leverage": candidate_plan.get("leverage"),
            "applied_leverage": candidate_plan.get("leverage"),
            "margin_type": candidate_plan.get("margin_type"),
            "stop_loss": stop_loss["price"],
            "targets": [target["price"] for target in targets],
            "step": None,
            "min_qty": None,
            "entry_order_id": None,
            "entry_client_order_id": None,
            "status": "KORUMA AKTİF",
            "created_at": now_iso(),
            "source": "external_adoption",
            "live": True,
            "protection_ids": list(candidate_plan.get("protection_ids", [])),
            "provenance_state": "ADOPTED_EXTERNAL",
            "protection_state": "UNKNOWN",
            "protection_cleanup_state": "IDLE",
            "protection_cleanup_pending_ids": [],
            "protection_cleanup_last_error": None,
            "protection_cleanup_attempted_at": None,
            "exchange_order_ids": [],
            "provenance_kind": "ADOPTED_EXTERNAL",
            "mutation_policy": "READ_ONLY_EXTERNAL",
            "persistence_status": "PENDING",
            "persistence_retry_count": 0,
            "persistence_next_retry_at": None,
            "persistence_last_error": None,
            "persistence_retry_exhausted": False,
            "adoption_snapshot": {
                "candidate_plan": candidate_plan,
                "matched_protection_orders": candidate.get("matched_protection_orders", []),
                "unmatched_protection_orders": candidate.get("unmatched_protection_orders", []),
                "warnings": candidate.get("warnings", []),
                "confirm_token": confirm_token,
            },
        }
        state["plans"] = {plan_id: plan, **state.get("plans", {})}
        add_event(
            state,
            "LIVE_PLAN_ADOPTED",
            f"{symbol} dış pozisyonu V25 read-only plan olarak sahiplenildi.",
            actor=user["id"],
            symbol=symbol,
            plan_id=plan_id,
            mutation_policy="READ_ONLY_EXTERNAL",
        )

        try:
            persistence_result = await persist_state_awaited(state)
        except Exception as exc:
            plan["persistence_status"] = "UNKNOWN"
            plan["persistence_last_error"] = sanitized_exception_message(exc)
            state["reconciliation_required"] = True
            add_event(
                state,
                "ADOPTION_PERSISTENCE_UNCERTAIN",
                "Dış pozisyon adoption plan persistence sonucu belirsiz; reconciliation gerekiyor.",
                symbol=symbol,
                plan_id=plan_id,
                exception_type=type(exc).__name__,
            )
            return {
                "ok": False,
                "code": "ADOPTION_PERSISTENCE_UNCERTAIN",
                "plan": plan,
                "persistence_status": "UNKNOWN",
                "reconciliation_required": True,
                "orders_created": False,
            }

        if persistence_result == "SKIPPED":
            plan["persistence_status"] = "UNKNOWN"
            state["reconciliation_required"] = True
            add_event(
                state,
                "ADOPTION_PERSISTENCE_UNCERTAIN",
                "Dış pozisyon adoption plan persistence atlandı; reconciliation gerekiyor.",
                symbol=symbol,
                plan_id=plan_id,
            )
            return {
                "ok": False,
                "code": "ADOPTION_PERSISTENCE_UNCERTAIN",
                "plan": plan,
                "persistence_status": "UNKNOWN",
                "reconciliation_required": True,
                "orders_created": False,
            }

        plan["persistence_status"] = "PERSISTED"
        return {
            "ok": True,
            "adopted": True,
            "plan": plan,
            "persistence_status": "PERSISTED",
            "persistence_result": persistence_result,
            "orders_created": False,
        }
    except (LiveExchangeError, BinanceDemoError) as exc:
        raise safe_exchange_error(exc) from exc
    finally:
        state["lock"].release()


@router.post("/arm")
async def v25_arm(request: Request, body: Confirmation) -> dict[str, Any]:
    user = execution_owner(request)
    await require_live_understanding(request, user, body.understood)
    state = request.app.state.v25_execution
    async with state["lock"]:
        if live_execution_blocked(state):
            raise HTTPException(423, "Canlı acil durdurma veya belirsiz uzlaştırma aktif; önce recovery tamamlanmalı.")
        release = readiness(request.app, state, request)
        if not release["ready"]:
            pending = next((item["label"] for item in release["gates"] if not item["passed"]), "hazırlık kapısı")
            raise HTTPException(423, f"Canlı kilit açılamadı: {pending} bekleniyor.")
        state["armed_until"] = time.time() + LIVE_ARM_SECONDS
        state["live_lock_reason"] = None
        state["real_trading_locked"] = False
        add_event(state, "LIVE_ARM", "Canlı yeni giriş izni 24 saat için açıldı.", actor=user["id"])
        persist_state(state)
    return public_status(request.app, request)


@router.post("/disarm")
async def v25_disarm(request: Request) -> dict[str, Any]:
    user = execution_owner(request)
    state = request.app.state.v25_execution
    from . import original_v2_live
    async with state["lock"]:
        if original_v2_live.running(state):
            original_v2_live.pause(state, "OWNER LIVE disarm")
        record_live_lock_reason(state, "USER_DISARM")
        state["armed_until"] = 0.0
        state["real_trading_locked"] = True
        state["live_auto_trade"] = False
        state["auto_authorization"] = initial_state()["auto_authorization"]
        state["auto"]["enabled"] = False
        state["auto"]["session_until"] = 0.0
        try:
            client = client_for(request.app, request)
            cancelled, unresolved = await cancel_pending_owned_limit_entries(client, state)
            if unresolved:
                lock_live_execution(state, "DISARM_ENTRY_CANCELLATION_UNCERTAIN", unknown=True)
                add_event(
                    state,
                    "LIVE_DISARM_CLEANUP_UNKNOWN",
                    "Disarm sırasında V25 LIMIT giriş temizliği doğrulanamadı; canlı yürütme reconciliation için kilitlendi.",
                    actor=user["id"],
                    unresolved=unresolved,
                    reconciliation_required=True,
                )
            else:
                add_event(state, "LIVE_DISARM_ENTRY_CLEANUP", f"Disarm sırasında {cancelled} V25 LIMIT giriş emri temizlendi.", actor=user["id"], cancelled=cancelled)
        except Exception as exc:
            lock_live_execution(state, "DISARM_ENTRY_CANCELLATION_FAILED", unknown=True)
            add_event(
                state,
                "LIVE_DISARM_CLEANUP_UNKNOWN",
                "Disarm sırasında V25 LIMIT giriş temizliği başarısız oldu; canlı yürütme reconciliation için kilitlendi.",
                actor=user["id"],
                exception_type=type(exc).__name__,
                reconciliation_required=True,
            )
        add_event(state, "LIVE_DISARM", "Canlı yeni girişler ve otomasyon kilitlendi; korumalar çalışmaya devam eder.", actor=user["id"])
        persist_state(state)
    return public_status(request.app, request)


@router.post("/recovery/check")
async def v25_recovery_check(request: Request, body: Confirmation) -> dict[str, Any]:
    """Reconcile a fail-closed state before allowing the owner to re-arm."""
    user = execution_owner(request)
    from .exchange_connections import _require_live_mfa
    await _require_live_mfa(request, user, body.totp_code)
    if body.confirmation.strip().upper() != "LIVE RECOVERY CHECK":
        raise HTTPException(422, "Recovery kontrolü için LIVE RECOVERY CHECK yazın.")
    state = request.app.state.v25_execution
    async with state["lock"]:
        try:
            await reconcile(request.app, credentials=live_credentials_status(request)[:2])
        except (LiveExchangeError, BinanceDemoError) as exc:
            raise safe_exchange_error(exc) from exc
    return public_status(request.app, request)


async def one_click_enabled(request: Request, user: dict[str, Any]) -> bool:
    """Hesabın "tek tıkla" ayarı: kullanıcı kendi hesabında açmıştır (Master > Canlı İşlem > Manuel)."""
    from . import account_settings, account_store
    try:
        doc = await account_store.read(request, str(user.get("id") or "")) or {}
        return account_settings.preferences(request, user, doc).get("one_click") is True
    except Exception:  # ayar okunamazsa güvenli taraf: yazı istenir
        return False


async def require_confirmation_or_one_click(request: Request, user: dict[str, Any], given: str, phrase: str, message: str) -> None:
    """Onay yazısı doğruysa geçer; yazı yoksa yalnız hesapta tek tıkla açıksa geçer. Yanlış yazı her zaman reddedilir."""
    typed = (given or "").strip().upper()
    if typed == phrase:
        return
    if typed == "" and await one_click_enabled(request, user):
        return
    raise HTTPException(422, message)


async def auto_authorize_manual(request: Request) -> None:
    """Sahibin isteğiyle ayrı "izin ver" adımı yok: manuel emir gönderilirken izin (24 sa risk izni) ya da ARM kapalıysa
    sunucu bunları sahibin hesabı için kendisi açar. Emri gönderen kişi "CANLI EMİR GÖNDER" onayını zaten vermiştir.

    Güvenlik kapıları atlanmaz: 2FA zorunlu, acil durdurma / belirsiz uzlaştırma / kurtarma varsa ARM açılmaz,
    hazırlık kapıları geçmezse hangi kapının beklendiği yazılır. Günlük zarar, pozisyon ve maruziyet sınırları emirde aynen denetlenir."""
    user = execution_owner(request)
    state = request.app.state.v25_execution
    if is_armed(state) and state.get("real_trading_locked") is False and consent_status(state, request).get("active"):
        return
    await require_live_understanding(request, user, True)
    async with state["lock"]:
        if live_execution_blocked(state) or not state.get("recovery_ready", False):
            return  # execute_live_order kesin sebebi yazar
        if not consent_status(state, request).get("active"):
            api_key, secret_key, fingerprint = live_credentials_status(request)
            if not api_key or len(secret_key) < 10 or not fingerprint:
                raise HTTPException(412, "Önce Borsa Bağlantıları bölümünden canlı Binance API anahtarını kaydedip aktifleştirin.")
            trading_account_id = current_trading_account_id(state, request, fingerprint)
            current_policy_digest = policy_digest(state["policy"])
            state["live_session_authorization"] = {
                "session_id": live_owner_binding(request), "user_id": str(user["id"]), "fingerprint": fingerprint,
                "trading_account_id": trading_account_id, "policy_digest": current_policy_digest,
                "auth_version": user.get("auth_version"), "auth_expires_at_epoch": None,
            }
            state["web_consent"] = {
                "accepted_at": now_iso(), "expires_at_epoch": time.time() + float(LIVE_CONSENT_SECONDS),
                "key_fingerprint": fingerprint, "user_id": str(user["id"]),
                "trading_account_id": trading_account_id, "policy_digest": current_policy_digest,
            }
            add_event(state, "LIVE_AUTO_CONSENT", "Manuel emirle birlikte 24 saatlik canlı risk izni otomatik verildi.", actor=user["id"])
        if not is_armed(state) or state.get("real_trading_locked") is not False:
            release = readiness(request.app, state, request)
            if not release["ready"]:
                pending = next((item["label"] for item in release["gates"] if not item["passed"]), "hazırlık kapısı")
                persist_state(state)
                raise HTTPException(423, f"Canlı kilit açılamadı: {pending} bekleniyor.")
            state["armed_until"] = time.time() + LIVE_ARM_SECONDS
            state["live_lock_reason"] = None
            state["real_trading_locked"] = False
            add_event(state, "LIVE_AUTO_ARM", "Manuel emirle birlikte canlı giriş izni 24 saat için otomatik açıldı.", actor=user["id"])
        persist_state(state)


@router.post("/order")
async def v25_order(request: Request, body: ManualLiveOrderRequest) -> dict[str, Any]:
    owner = execution_owner(request)
    await require_confirmation_or_one_click(request, owner, body.confirmation, "CANLI EMİR GÖNDER", "Canlı manuel emir için CANLI EMİR GÖNDER yazın.")
    await auto_authorize_manual(request)
    payload = body.model_dump(exclude={"confirmation"})
    return await execute_live_order(request.app, LiveOrderRequest(**payload), source="MANUAL", request=request)


@router.post("/auto/start")
async def v25_auto_start(request: Request, body: AutoStartConfirmation) -> dict[str, Any]:
    await release_manual_hedge(request)
    return await _start_live_auto_session(request, body)


async def require_live_understanding(request: Request, user: dict[str, Any], understood: bool) -> None:
    from . import account_settings
    if understood is not True:
        raise HTTPException(422, "Gerçek parayla işlem ve kayıp riskini anladım kutusunu onaylayın.")
    if not await account_settings.enabled(request, user):
        raise HTTPException(403, "LIVE için site girişinde 2FA korumasını etkinleştirin.")


async def _start_live_auto_session(
    request: Request, body: Confirmation, *,
    state_lock_held: bool = False,
    unlimited_daily_trades: bool = False,
) -> dict[str, Any]:
    user = execution_owner(request)
    await require_live_understanding(request, user, body.understood)
    state = request.app.state.v25_execution
    from . import original_v2_live
    if original_v2_live.running(state):
        raise HTTPException(409, "Önce Original V2 LIVE otomasyonunu durdurun.")
    if auto_session_is_active(state):
        raise HTTPException(409, "Canlı otomasyon zaten aktif; mevcut oturum uzatılmadı.")
    if state["policy"].get("interval") != "15m":
        logger.warning("LIVE_AUTO_TIMEFRAME_UNSUPPORTED: LIVE Auto Trade requires 15m")
        raise HTTPException(422, detail={
            "code": "LIVE_AUTO_TIMEFRAME_UNSUPPORTED",
            "message": "LIVE Auto Trade yalnızca 15m zaman diliminde çalışır. Başlatmak için timeframe'i 15m seçip politikayı kaydedin.",
            "required_interval": "15m",
        })
    allowed, reason = live_auto_start_gate(request.app, state, request, unlimited_daily_trades=unlimited_daily_trades,
                                          tolerate_healthy_plans=unlimited_daily_trades)
    if not allowed:
        raise HTTPException(423, reason)
    lock_context = nullcontext() if state_lock_held else state["lock"]
    async with lock_context:
        if original_v2_live.running(state) or auto_session_is_active(state):
            raise HTTPException(409, "Canlı otomasyon zaten aktif; mevcut oturum uzatılmadı.")
        if state["policy"].get("interval") != "15m":
            raise HTTPException(423, "Onay sırasında politika değişti; LIVE Auto Trade yalnız 15m ile başlar.")
        allowed, reason = live_auto_start_gate(request.app, state, request, unlimited_daily_trades=unlimited_daily_trades,
                                          tolerate_healthy_plans=unlimited_daily_trades)
        if not allowed:
            raise HTTPException(423, reason)
        state["auto"].update({"enabled": True, "session_until": time.time() + LIVE_AUTO_SESSION_SECONDS, "last_error": None, "last_decision": "Bir saatlik gözetimli canlı tarama başlatıldı."})
        state["live_auto_trade"] = True
        state["real_trading_locked"] = False
        state["armed_until"] = 0.0
        api_key, secret_key, fingerprint = live_credentials_status(request)
        live_authorization = state.get("live_session_authorization") or {}
        if not fingerprint and all(str(live_authorization.get(key) or "").strip() for key in ("session_id", "user_id", "fingerprint")):
            live_authorization = dict(live_authorization)
            fingerprint = str(live_authorization["fingerprint"])
        else:
            live_authorization = {
                "session_id": live_owner_binding(request),
                "user_id": str(user["id"]),
                "fingerprint": fingerprint if api_key and secret_key else "",
                "auth_version": user.get("auth_version"),
                "auth_expires_at_epoch": None,
            }
        state["auto_authorization"] = {
            **live_authorization,
            "expires_at_epoch": state["auto"]["session_until"],
            "auth_expires_at_epoch": None,
        }
        add_event(state, "LIVE_AUTO_START", "Canlı otomasyon 24 saatlik ARM penceresi içinden bir saatlik gözetimli oturum için açıldı.", actor=user["id"])
        persist_state(state)
    return public_status(request.app, request)


@router.post("/auto/stop")
async def v25_auto_stop(request: Request) -> dict[str, Any]:
    user = execution_owner(request)
    state = request.app.state.v25_execution
    from . import original_v2_live
    async with state["lock"]:
        if original_v2_live.running(state):
            original_v2_live.pause(state, "OWNER LIVE otomasyonunu durdurdu")
        state["auto"]["enabled"] = False
        state["auto"]["session_until"] = 0.0
        state["real_trading_locked"] = float(state.get("armed_until") or 0) <= time.time()
        state["live_auto_trade"] = False
        state["auto_authorization"] = initial_state()["auto_authorization"]
        state["auto"]["last_decision"] = "Yeni otomatik canlı girişler durduruldu."
        add_event(state, "LIVE_AUTO_STOP", "Canlı otomasyon durduruldu; mevcut Stop/TP korumaları açık.", actor=user["id"])
        persist_state(state)
    return public_status(request.app, request)


@router.post("/position/close")
async def v25_close(request: Request, body: CloseRequest) -> dict[str, Any]:
    user = execution_owner(request)
    await require_confirmation_or_one_click(request, user, body.confirmation, "CANLI POZİSYONU KAPAT", "Kapatmak için CANLI POZİSYONU KAPAT yazın.")
    state = request.app.state.v25_execution
    # Süre ölçümü: kullanıcı "bastığım an ile dolduğu an" farkını görebilsin (kilit beklemesi + borsa süresi).
    started = time.monotonic()
    # Kapatma, uzlaştırma/koruma döngüsüyle aynı kilit altında çalışır: aynı sembolde kapanış, stop ve
    # yeniden giriş olayları iç içe geçip çift emir ya da çelişen plan durumu üretemez.
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        lock_wait_ms = int((time.monotonic() - started) * 1000)
        plan = state.get("plans", {}).get(body.plan_id)
        if not plan:
            raise HTTPException(404, "Tracked canlı plan bulunamadı.")
        if not live_plan_can_mutate(plan):
            # Plan sahipliği/yönü doğrulanamıyor (ör. YÖN UYUŞMAZLIĞI): kullanıcı yine de kapatmak istiyor. Borsadaki
            # gerçek miktar reduce-only piyasa emriyle kapatılır; plan yönüne bakılmaz, ters pozisyon açılmaz.
            symbol = str(plan.get("symbol") or "").upper()
            if not symbol:
                raise HTTPException(423, "Canlı plan provenance doğrulanmadı; pozisyon sahiplenilmedi.")
            try:
                result = await close_manual_symbol(plan_client(client_for(request.app, request), plan), symbol, f"manual-close-ext-{symbol}-{int(time.time())}", body.limit_price)
            except LiveExchangeError as exc:
                raise safe_exchange_error(exc) from exc
            if result is None:
                raise HTTPException(409, f"{symbol} için Binance'ta açık pozisyon bulunamadı; zaten kapanmış olabilir.")
            fill_price = close_fill_price(result)
            add_event(state, "LIVE_CLOSE", f"{symbol} doğrulanamayan plan pozisyonu kullanıcı isteğiyle reduce-only kapatıldı.", actor=user["id"], symbol=symbol,
                      fill_price=fill_price, total_ms=int((time.monotonic() - started) * 1000))
            persist_state(state)
            await sweep_ticket_orders(client_for(request.app, request), state, symbol)
            await refresh_snapshot_after_close(request, state)
            return {"ok": True, "order_id": result.get("orderId"), "plan": plan, "fill_price": fill_price,
                    "lock_wait_ms": lock_wait_ms, "total_ms": int((time.monotonic() - started) * 1000), "close_mode": result.get("close_mode")}
        try:
            close_intent = f"manual-close-{plan['id']}"
            close_client_id = client_id_for("CLOSE", close_intent)
            close_ids = plan.setdefault("close_client_order_ids", [])
            if close_client_id not in close_ids:
                close_ids.append(close_client_id)
            persist_state(state)
            result = await close_manual_symbol(plan_client(client_for(request.app, request), plan), plan["symbol"], close_intent, body.limit_price)
            if result and result.get("orderId"):
                order_id = int(result["orderId"])
                known = plan.setdefault("exchange_order_ids", [])
                if order_id not in known:
                    known.append(order_id)
            plan["close_reason"] = close_reason_for_intent(close_intent)
            plan["status"] = "KAPATMA EMRİ GÖNDERİLDİ" if result else "KAPANDI"
            total_ms = int((time.monotonic() - started) * 1000)
            fill_price = close_fill_price(result)
            add_event(state, "LIVE_CLOSE", f"{plan['symbol']} tracked pozisyon reduce-only kapatıldı.", actor=user["id"], symbol=plan["symbol"],
                      fill_price=fill_price, lock_wait_ms=lock_wait_ms, total_ms=total_ms)
            persist_state(state)
            await sweep_ticket_orders(client_for(request.app, request), state, plan["symbol"])
            await refresh_snapshot_after_close(request, state)
            return {"ok": True, "order_id": result.get("orderId") if result else None, "plan": plan,
                    "fill_price": fill_price, "lock_wait_ms": lock_wait_ms, "total_ms": total_ms, "close_mode": (result or {}).get("close_mode")}
        except LiveExchangeError as exc:
            raise safe_exchange_error(exc) from exc


class CloseExternalRequest(BaseModel):
    symbol: str = Field(min_length=6, max_length=24, pattern=r"^[A-Z0-9]{2,20}USDT$")
    confirmation: str = Field(default="", max_length=64)
    position_side: Literal["LONG", "SHORT"] | None = None
    limit_price: float | None = Field(default=None, gt=0, allow_inf_nan=False)


@router.post("/position/close-external")
async def v25_close_external(request: Request, body: CloseExternalRequest) -> dict[str, Any]:
    """Planı olmayan (dış) açık pozisyonu kullanıcının isteğiyle kapatır: borsada gerçekten açık olan miktar,
    reduce-only piyasa emriyle kapanır (ters yönde yeni pozisyon açılmaz). Başka emre dokunulmaz."""
    user = execution_owner(request)
    await require_confirmation_or_one_click(request, user, body.confirmation, "CANLI POZİSYONU KAPAT", "Kapatmak için CANLI POZİSYONU KAPAT yazın.")
    state = request.app.state.v25_execution
    started = time.monotonic()
    async with position_guard(state, body.symbol.upper()):
        symbol = body.symbol.upper()
        try:
            intent = f"manual-close-ext-{symbol}-{int(time.time())}"
            client = client_for(request.app, request)
            if body.position_side:
                client = client.side_view(body.position_side)
            elif state.get("manual_hedge"):
                raise HTTPException(409, f"{symbol}: Hedge açıkken hangi tarafın (Long/Short) kapatılacağı belirtilmeli; sayfayı yenile.")
            result = await close_manual_symbol(client, symbol, intent, body.limit_price)
        except LiveExchangeError as exc:
            raise safe_exchange_error(exc) from exc
        if result is None:
            raise HTTPException(409, f"{symbol} için Binance'ta açık pozisyon bulunamadı; zaten kapanmış olabilir.")
        fill_price = close_fill_price(result)
        total_ms = int((time.monotonic() - started) * 1000)
        add_event(state, "LIVE_CLOSE", f"{symbol} dış pozisyon kullanıcı isteğiyle reduce-only kapatıldı.", actor=user["id"], symbol=symbol,
                  fill_price=fill_price, total_ms=total_ms)
        persist_state(state)
        await sweep_ticket_orders(client_for(request.app, request), state, symbol)
        await refresh_snapshot_after_close(request, state)
        return {"ok": True, "order_id": result.get("orderId"), "fill_price": fill_price, "total_ms": total_ms, "close_mode": result.get("close_mode")}


class ManualProtectionRequest(BaseModel):
    plan_id: str = Field(min_length=6, max_length=64)
    stop_loss: float | None = Field(default=None, gt=0)
    tp1: float | None = Field(default=None, gt=0)
    tp2: float | None = Field(default=None, gt=0)
    tp3: float | None = Field(default=None, gt=0)
    confirmation: str = Field(default="", max_length=64)


class ManualReduceRequest(BaseModel):
    plan_id: str = Field(min_length=6, max_length=64)
    percent: Literal[25, 50, 75]
    confirmation: str = Field(default="", max_length=64)


class ManualAddRequest(BaseModel):
    plan_id: str = Field(min_length=6, max_length=64)
    margin_usdt: float = Field(ge=5, le=HARD_MAX_MARGIN_USDT, allow_inf_nan=False)
    confirmation: str = Field(min_length=1, max_length=64)


@router.post("/position/protection")
async def v25_manual_protection(request: Request, body: ManualProtectionRequest) -> dict[str, Any]:
    """Manuel pozisyonda stop/hedef değiştir (yalnız MANUEL planlar)."""
    user = execution_owner(request)
    await require_confirmation_or_one_click(request, user, body.confirmation, "KORUMAYI GÜNCELLE", "Değiştirmek için KORUMAYI GÜNCELLE yazın.")
    targets = {index: value for index, value in ((1, body.tp1), (2, body.tp2), (3, body.tp3)) if value is not None}
    if body.stop_loss is None and not targets:
        raise HTTPException(422, "Değiştirilecek stop veya hedef yok.")
    state = request.app.state.v25_execution
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        plan = state.get("plans", {}).get(body.plan_id)
        try:
            result = await manual_update_protection(plan_client(client_for(request.app, request), plan), state, plan,
                                                    stop_loss=body.stop_loss, targets=targets)
        except ManualPlanActionError as exc:
            persist_state(state)
            raise HTTPException(exc.http_status, str(exc)) from exc
        except LiveExchangeError as exc:
            persist_state(state)
            raise safe_exchange_error(exc) from exc
        add_event(state, "MANUAL_PROTECTION_REQUEST", "Manuel koruma değişikliği uygulandı.", actor=user["id"], plan_id=body.plan_id)
        persist_state(state)
    return {"ok": True, **result, "plan": plan}


class PendingEntryUpdateRequest(BaseModel):
    plan_id: str = Field(min_length=6, max_length=64)
    stop_loss: float | None = Field(default=None, gt=0)
    tp1: float | None = Field(default=None, gt=0)
    tp2: float | None = Field(default=None, gt=0)
    tp3: float | None = Field(default=None, gt=0)
    profit_usdt: float | None = Field(default=None, gt=0, le=1_000_000)
    confirmation: str = Field(default="", max_length=64)


class PendingEntryCancelRequest(BaseModel):
    plan_id: str = Field(min_length=6, max_length=64)
    confirmation: str = Field(default="", max_length=64)


@router.post("/pending/update")
async def v25_pending_update(request: Request, body: PendingEntryUpdateRequest) -> dict[str, Any]:
    """Dolum bekleyen manuel LIMIT girişinin stop/hedef/kâr hedefini değiştir."""
    user = execution_owner(request)
    await require_confirmation_or_one_click(request, user, body.confirmation, "KORUMAYI GÜNCELLE", "Değiştirmek için KORUMAYI GÜNCELLE yazın.")
    targets = {index: value for index, value in ((1, body.tp1), (2, body.tp2), (3, body.tp3)) if value is not None}
    if body.stop_loss is None and not targets and body.profit_usdt is None:
        raise HTTPException(422, "Değiştirilecek stop, hedef veya kâr tutarı yok.")
    state = request.app.state.v25_execution
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        plan = state.get("plans", {}).get(body.plan_id)
        try:
            result = await update_pending_entry(plan_client(client_for(request.app, request), plan), state, plan,
                                                stop_loss=body.stop_loss, targets=targets, profit_usdt=body.profit_usdt)
        except ManualPlanActionError as exc:
            raise HTTPException(exc.http_status, str(exc)) from exc
        except LiveExchangeError as exc:
            raise safe_exchange_error(exc) from exc
        add_event(state, "PENDING_ENTRY_UPDATE", "Bekleyen giriş emrinin stop/hedefi güncellendi.", actor=user["id"], plan_id=body.plan_id)
        persist_state(state)
    return {"ok": True, **result, "plan": plan}


class PendingRepriceRequest(BaseModel):
    plan_id: str = Field(min_length=6, max_length=64)
    limit_price: float = Field(gt=0, allow_inf_nan=False)
    confirmation: str = Field(default="", max_length=64)


@router.post("/pending/reprice")
async def v25_pending_reprice(request: Request, body: PendingRepriceRequest) -> dict[str, Any]:
    """Bekleyen manuel LIMIT girişin fiyatını değiştirir (grafikte sürükleme)."""
    user = execution_owner(request)
    await require_confirmation_or_one_click(request, user, body.confirmation, "KORUMAYI GÜNCELLE", "Emri değiştirmek için KORUMAYI GÜNCELLE yazın.")
    state = request.app.state.v25_execution
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        plan = state.get("plans", {}).get(body.plan_id)
        try:
            result = await reprice_pending_entry(plan_client(client_for(request.app, request), plan), state, plan, body.limit_price)
        except ManualPlanActionError as exc:
            persist_state(state)
            raise HTTPException(exc.http_status, str(exc)) from exc
        except LiveExchangeError as exc:
            persist_state(state)
            raise safe_exchange_error(exc) from exc
        persist_state(state)
    return {"ok": True, **result, "plan": plan}


@router.post("/pending/cancel")
async def v25_pending_cancel(request: Request, body: PendingEntryCancelRequest) -> dict[str, Any]:
    """Dolum bekleyen manuel LIMIT giriş emrini iptal et."""
    user = execution_owner(request)
    await require_confirmation_or_one_click(request, user, body.confirmation, "EMRİ İPTAL ET", "İptal için EMRİ İPTAL ET yazın.")
    state = request.app.state.v25_execution
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        plan = state.get("plans", {}).get(body.plan_id)
        try:
            result = await cancel_pending_entry(plan_client(client_for(request.app, request), plan), state, plan)
        except ManualPlanActionError as exc:
            persist_state(state)
            raise HTTPException(exc.http_status, str(exc)) from exc
        except LiveExchangeError as exc:
            persist_state(state)
            raise safe_exchange_error(exc) from exc
        add_event(state, "LIVE_ENTRY_CANCELLED", f"{plan.get('symbol')} bekleyen giriş emri kullanıcı isteğiyle iptal edildi.", actor=user["id"], symbol=plan.get("symbol"), plan_id=body.plan_id)
        persist_state(state)
    return {"ok": True, **result, "plan": plan}


class ManualRemoveTargetRequest(BaseModel):
    plan_id: str = Field(min_length=6, max_length=64)
    index: Literal[1, 2, 3]
    confirmation: str = Field(min_length=1, max_length=64)


@router.post("/position/target-remove")
async def v25_manual_remove_target(request: Request, body: ManualRemoveTargetRequest) -> dict[str, Any]:
    """Manuel pozisyonda bir hedefi (TP1/TP2/TP3) kaldır; Stop yerinde kalır (yalnız MANUEL planlar)."""
    user = execution_owner(request)
    if body.confirmation.strip().upper() != "HEDEFİ KALDIR":
        raise HTTPException(422, "Hedefi kaldırmak için HEDEFİ KALDIR yazın.")
    state = request.app.state.v25_execution
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        plan = state.get("plans", {}).get(body.plan_id)
        try:
            result = await manual_remove_target(plan_client(client_for(request.app, request), plan), state, plan, index=int(body.index))
        except ManualPlanActionError as exc:
            persist_state(state)
            raise HTTPException(exc.http_status, str(exc)) from exc
        except LiveExchangeError as exc:
            persist_state(state)
            raise safe_exchange_error(exc) from exc
        add_event(state, "MANUAL_TARGET_REMOVE_REQUEST", "Manuel hedef kaldırma uygulandı.", actor=user["id"], plan_id=body.plan_id)
        persist_state(state)
    return {"ok": True, **result, "plan": plan}


class ManualTrailRequest(BaseModel):
    plan_id: str = Field(min_length=6, max_length=64)
    pct: float | None = Field(default=None, gt=0, le=100)
    confirmation: str = Field(default="", max_length=64)


@router.post("/position/trail")
async def v25_manual_trail(request: Request, body: ManualTrailRequest) -> dict[str, Any]:
    """Manuel pozisyon için sunucu tarafı iz süren stopu aç/kapat (yalnız MANUEL planlar)."""
    from . import manual_trail

    user = execution_owner(request)
    await require_confirmation_or_one_click(request, user, body.confirmation, "İZ SÜREN STOP", "İz süren stopu değiştirmek için İZ SÜREN STOP yazın.")
    pct = None
    if body.pct is not None:
        pct = manual_trail.valid_trail_pct(body.pct)
        if pct is None:
            raise HTTPException(422, "İz süren mesafe %0,3 ile %10 arasında olmalı.")
    state = request.app.state.v25_execution
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        plan = state.get("plans", {}).get(body.plan_id)
        try:
            _manual_plan_guard(state, plan)
        except ManualPlanActionError as exc:
            raise HTTPException(exc.http_status, str(exc)) from exc
        if pct is not None and plan_is_user_no_stop(plan):
            raise HTTPException(422, "İz süren stop için önce bir stop ekle.")
        if pct is None:
            plan.pop("trail", None)
            add_event(state, "MANUAL_TRAIL_OFF", f"{plan['symbol']} iz süren stop kapatıldı.", actor=user["id"], plan_id=body.plan_id)
        else:
            plan["trail"] = manual_trail.trail_config(pct, now_iso())
            add_event(state, "MANUAL_TRAIL_ON", f"{plan['symbol']} iz süren stop %{pct} mesafeyle açıldı.", actor=user["id"], plan_id=body.plan_id)
        persist_state(state)
    return {"ok": True, "trail_pct": float(pct) if pct is not None else None, "plan": plan}


class ManualCloseTargetRequest(BaseModel):
    plan_id: str = Field(min_length=6, max_length=64)
    mode: Literal["price", "profit", "off"]
    value: float | None = Field(default=None, gt=0)
    confirmation: str = Field(min_length=1, max_length=64)


@router.post("/position/close-target")
async def v25_manual_close_target(request: Request, body: ManualCloseTargetRequest) -> dict[str, Any]:
    """Manuel pozisyon için kapanış hedefi kur/kaldır: "fiyat X olunca kapat" ya da "net Y USDT kârda kapat" (yalnız MANUEL planlar)."""
    from . import manual_close_target

    user = execution_owner(request)
    if body.confirmation.strip().upper() != "KAPANIŞ HEDEFİ":
        raise HTTPException(422, "Kapanış hedefi için KAPANIŞ HEDEFİ yazın.")
    state = request.app.state.v25_execution
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        plan = state.get("plans", {}).get(body.plan_id)
        try:
            _manual_plan_guard(state, plan)
        except ManualPlanActionError as exc:
            raise HTTPException(exc.http_status, str(exc)) from exc
        if body.mode == "off":
            plan.pop("close_target", None)
            add_event(state, "MANUAL_TARGET_OFF", f"{plan['symbol']} kapanış hedefi kaldırıldı.", actor=user["id"], plan_id=body.plan_id)
            persist_state(state)
            return {"ok": True, "close_target": None, "plan": plan}
        mark = None
        if body.mode == "price":
            try:
                position = await live_plan_position(plan_client(client_for(request.app, request), plan), plan["symbol"])
            except LiveExchangeError as exc:
                raise safe_exchange_error(exc) from exc
            if position is None or position["direction"] != plan.get("direction"):
                raise HTTPException(409, "Borsada bu plana ait açık pozisyon doğrulanamadı.")
            mark = position.get("mark_price")
        try:
            target = manual_close_target.build_target(body.mode, body.value, mark, now_iso())
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        plan["close_target"] = target
        add_event(state, "MANUAL_TARGET_ON", f"{plan['symbol']} kapanış hedefi kuruldu: {manual_close_target.describe(target)}.", actor=user["id"], plan_id=body.plan_id)
        persist_state(state)
    return {"ok": True, "close_target": target, "plan": plan}


@router.post("/position/reduce")
async def v25_manual_reduce(request: Request, body: ManualReduceRequest) -> dict[str, Any]:
    """Manuel pozisyonun bir kısmını reduce-only kapat (yalnız MANUEL planlar)."""
    user = execution_owner(request)
    await require_confirmation_or_one_click(request, user, body.confirmation, "KISMİ KAPAT", "Kısmi kapatma için KISMİ KAPAT yazın.")
    state = request.app.state.v25_execution
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        plan = state.get("plans", {}).get(body.plan_id)
        try:
            result = await manual_reduce_position(plan_client(client_for(request.app, request), plan), state, plan, percent=int(body.percent))
        except ManualPlanActionError as exc:
            persist_state(state)
            raise HTTPException(exc.http_status, str(exc)) from exc
        except LiveExchangeError as exc:
            persist_state(state)
            raise safe_exchange_error(exc) from exc
        add_event(state, "MANUAL_REDUCE_REQUEST", "Manuel kısmi kapatma uygulandı.", actor=user["id"], plan_id=body.plan_id)
        persist_state(state)
    return {"ok": True, **result, "plan": plan}


@router.post("/position/add")
async def v25_manual_add(request: Request, body: ManualAddRequest) -> dict[str, Any]:
    """Manuel pozisyona aynı yönde ek alım (yalnız MANUEL ve doğrulanmış planlar)."""
    user = execution_owner(request)
    if body.confirmation.strip().upper() != "EK ALIM":
        raise HTTPException(422, "Ek alım için EK ALIM yazın.")
    state = request.app.state.v25_execution
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        plan = state.get("plans", {}).get(body.plan_id)
        try:
            result = await manual_add_to_position(plan_client(client_for(request.app, request), plan), state, plan, margin_usdt=body.margin_usdt)
        except ManualPlanActionError as exc:
            persist_state(state)
            raise HTTPException(exc.http_status, str(exc)) from exc
        except LiveExchangeError as exc:
            persist_state(state)
            raise safe_exchange_error(exc) from exc
        add_event(state, "MANUAL_ADD_REQUEST", "Manuel ek alım uygulandı.", actor=user["id"], plan_id=body.plan_id)
        persist_state(state)
    return {"ok": True, **result, "plan": plan}


MANUAL_DAILY_AUTO_PCT = 5.0   # "Otomatik": cüzdan bakiyesinin %5'i (en az 5 USDT)


def utc_day_key(now: datetime | None = None) -> str:
    return (now or datetime.now(timezone.utc)).astimezone(timezone.utc).date().isoformat()


def manual_daily_limit_today(state: dict[str, Any], now: datetime | None = None) -> dict[str, Any] | None:
    """Kullanıcının BUGÜN manuel işlemler için seçtiği günlük zarar sınırı kaydı; bugün seçilmediyse None."""
    record = state.get("manual_daily_limit")
    if not isinstance(record, dict) or record.get("day") != utc_day_key(now) or record.get("mode") not in {"fixed", "auto", "none"}:
        return None
    return record


def manual_daily_limit_usdt(record: dict[str, Any] | None, wallet: Any) -> float | None:
    """Seçimin USDT karşılığı. None: bugün sınır yok (ya da seçim yapılmadı; çağıran ayırt eder)."""
    if not record or record.get("mode") == "none":
        return None
    if record.get("mode") == "fixed":
        try:
            value = float(record.get("usdt"))
        except (TypeError, ValueError):
            return None
        return value if math.isfinite(value) and value > 0 else None
    try:
        balance = float(wallet)
    except (TypeError, ValueError):
        balance = 0.0
    if not math.isfinite(balance) or balance <= 0:
        return 5.0
    return round(max(5.0, balance * MANUAL_DAILY_AUTO_PCT / 100), 2)


def next_utc_reset(now: datetime | None = None) -> str:
    """Günlük sınırın sıfırlandığı an: bir sonraki UTC gece yarısı (ISO, UTC)."""
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    midnight = datetime(current.year, current.month, current.day, tzinfo=timezone.utc) + timedelta(days=1)
    return midnight.isoformat().replace("+00:00", "Z")


def _finite(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def manual_daily_limit_view(state: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
    """Ekrandaki günlük sınır satırı: seçim, bugün geçerli tutar, bugünkü zarar, kalan, sıfırlanma anı ve sınır dolduysa
    sebebi. "blocked" yalnız emir yolundaki manual_daily_loss_problem ile aynı sonucu verir (ekran ile sunucu ayrışmaz)."""
    record = manual_daily_limit_today(state, now)
    wallet = (state.get("snapshot") or {}).get("wallet_balance")
    fallback = (state.get("policy") or {}).get("daily_loss_limit")
    if record is not None:
        effective = manual_daily_limit_usdt(record, wallet)
    else:
        effective = _finite(fallback)
    realized = _finite(live_daily_metrics(state).get("realized_pnl"))
    unrealized = _finite((state.get("snapshot") or {}).get("unrealized_pnl"))
    problem = manual_daily_loss_problem(state, realized or 0, unrealized or 0) if realized is not None else None
    loss_today = max(0.0, -(realized or 0.0)) if realized is not None else None
    return {"set_today": record is not None, "mode": record.get("mode") if record else None,
            "usdt": manual_daily_limit_usdt(record, wallet), "auto_pct": MANUAL_DAILY_AUTO_PCT,
            "fallback_usdt": fallback,
            "effective_usdt": effective,
            "realized_today": None if realized is None else round(realized, 4),
            "open_pnl": None if unrealized is None else round(unrealized, 4),
            "remaining_usdt": None if effective is None or loss_today is None else round(max(0.0, effective - loss_today), 4),
            "blocked": problem is not None, "reason": problem,
            "resets_at": next_utc_reset(now)}


def manual_daily_loss_problem(state: dict[str, Any], realized: Any, unrealized: Any) -> str | None:
    """Manuel ek işlem için günlük zarar kontrolü. Bugün seçim yoksa genel risk limiti uygulanır; "sınır yok" seçildiyse kontrol yok."""
    record = manual_daily_limit_today(state)
    if record is not None:
        limit = manual_daily_limit_usdt(record, (state.get("snapshot") or {}).get("wallet_balance"))
        if limit is None:
            return None
    else:
        try:
            limit = float((state.get("policy") or {}).get("daily_loss_limit"))
        except (TypeError, ValueError):
            return "Günlük zarar sınırı okunamadı; işlem açılmadı."
    try:
        realized_value, unrealized_value = float(realized or 0), float(unrealized or 0)
    except (TypeError, ValueError):
        return "Günlük kâr/zarar okunamadı; işlem açılmadı."
    if realized_value <= -limit:
        return f"Bugünkü günlük zarar sınırına ({limit:.2f} USDT) ulaşıldı; yeni işlem açılmaz."
    if unrealized_value <= -limit:
        return f"Açık işlemlerin zararı günlük sınırı ({limit:.2f} USDT) aştı; yeni işlem açılmaz."
    return None


class ManualDailyLimitRequest(BaseModel):
    mode: Literal["fixed", "auto", "none"]
    usdt: float | None = Field(default=None, ge=5, le=HARD_MAX_DAILY_LOSS_USDT, allow_inf_nan=False)

    @model_validator(mode="after")
    def _fixed_needs_amount(self) -> "ManualDailyLimitRequest":
        if self.mode == "fixed" and self.usdt is None:
            raise ValueError("Sabit sınır için tutar gerekli.")
        if self.mode != "fixed":
            self.usdt = None
        return self


# Manuel canlı işlem ekranının tek seferlik bilgilendirme kartı. Metin değişirse sürüm artırılır; kullanıcı yeniden onaylar.
MANUAL_INTRO_VERSION = 1


def manual_intro_view(state: dict[str, Any]) -> dict[str, Any]:
    record = state.get("manual_intro_ack")
    acked = isinstance(record, dict) and record.get("version") == MANUAL_INTRO_VERSION
    return {"version": MANUAL_INTRO_VERSION, "acknowledged": acked, "at": record.get("at") if acked else None}


class ManualIntroAckRequest(BaseModel):
    version: int = Field(ge=1, le=1000)


@router.post("/manual/intro-ack")
async def v25_manual_intro_ack(request: Request, body: ManualIntroAckRequest) -> dict[str, Any]:
    """Kullanıcı canlı işlem ekranındaki bilgilendirme kartını okudu. Emir ve risk kurallarını değiştirmez; yalnız kartı gizler."""
    user = execution_owner(request)
    state = request.app.state.v25_execution
    if body.version != MANUAL_INTRO_VERSION:
        raise HTTPException(409, "Bilgilendirme metni güncellendi; sayfayı yenileyip yeniden oku.")
    state["manual_intro_ack"] = {"version": body.version, "at": now_iso(), "user_id": user["id"]}
    add_event(state, "MANUAL_INTRO_ACK", f"Canlı işlem bilgilendirmesi okundu (sürüm {body.version}).", actor=user["id"])
    persist_state(state)
    return {"ok": True, "manual_intro": manual_intro_view(state)}


@router.post("/manual/daily-limit")
async def v25_manual_daily_limit(request: Request, body: ManualDailyLimitRequest) -> dict[str, Any]:
    """Manuel işlemler için bugünün zarar sınırı. Zorunlu değil; her gün ilk emirde ekran sorar."""
    user = execution_owner(request)
    state = request.app.state.v25_execution
    state["manual_daily_limit"] = {"day": utc_day_key(), "mode": body.mode, "usdt": body.usdt, "set_at": now_iso(), "user_id": user["id"]}
    add_event(state, "MANUAL_DAILY_LIMIT", {"fixed": f"Bugün manuel zarar sınırı {body.usdt:g} USDT." if body.usdt else "",
                                            "auto": f"Bugün manuel zarar sınırı otomatik (bakiyenin %{MANUAL_DAILY_AUTO_PCT:g}'i).",
                                            "none": "Bugün manuel işlemler için zarar sınırı yok (kullanıcı seçimi)."}[body.mode], actor=user["id"])
    persist_state(state)
    return {"ok": True, "manual_daily_limit": manual_daily_limit_view(state)}


def _ticket_plan_for_symbol(state: dict[str, Any], symbol: str, side: str | None = None) -> tuple[dict[str, Any] | None, str | None]:
    """Coindeki etkin plan. İkinci değer: neden ek işlem açılamayacağı (yoksa None)."""
    active = [plan for plan in state.get("plans", {}).values()
              if isinstance(plan, dict) and str(plan.get("symbol") or "").upper() == symbol and live_plan_is_active(plan)
              and (side is None or hedge_side(plan) in (None, side))]
    if not active:
        return None, None
    if any(plan.get("source") != "MANUAL" for plan in active):
        return active[0], "Bu coinde otomatik strateji işlemi açık; manuel işlem eklenemez."
    if len(active) > 1:
        return active[0], "Bu coinde birden fazla kayıt var; önce Pozisyonlar sekmesinden kontrol et."
    plan = active[0]
    if str(plan.get("status") or "").upper() == PENDING_ENTRY_STATUS:
        return plan, "Bu coinde bekleyen limit emir var; dolmasını bekle ya da iptal et."
    return plan, None


async def manual_close_ticket(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any] | None, ticket_id: str) -> dict[str, Any]:
    """Aynı coindeki işlemlerden yalnız birini reduce-only kapatır. Son işlem için tam kapatma kullanılmalıdır."""
    _manual_plan_guard(state, plan)
    assert plan is not None
    symbol, direction = plan["symbol"], plan["direction"]
    position = await live_plan_position(client, symbol)
    if position is None or position["direction"] != direction:
        raise ManualPlanActionError("Borsada bu plana ait açık pozisyon doğrulanamadı.", http_status=409)
    rules = await live_symbol_rules(client, symbol, "MARKET")
    tickets = manual_tickets.reconcile(plan, position["quantity"], position["entry_price"], now=now_iso(), step=rules["step"])
    ticket = next((item for item in tickets if item["id"] == ticket_id), None)
    if ticket is None:
        persist_state(state)
        raise ManualPlanActionError("İşlem bulunamadı; kapanmış olabilir. Liste yenilendi.", http_status=404)
    if len(tickets) <= 1:
        persist_state(state)
        raise ManualPlanActionError("Bu coindeki son işlem; pozisyonun tamamını kapat.", http_status=409)
    persist_state(state)
    result = await manual_reduce_position(client, state, plan, quantity_to_close=Decimal(ticket["quantity"]))
    manual_tickets.remove_ticket(plan, ticket_id)
    manual_tickets.reconcile(plan, result.get("remaining_quantity"), position["entry_price"], now=now_iso(), step=rules["step"])
    persist_state(state)
    return {**result, "closed_ticket": ticket}


class TicketCloseRequest(BaseModel):
    plan_id: str = Field(min_length=6, max_length=64)
    ticket_id: str = Field(pattern=r"^t[0-9]{1,4}$")
    confirmation: str = Field(default="", max_length=64)


async def release_manual_hedge(request: Request) -> None:
    """Bot ve otomatik işlem tek yön ister: başlatılırken hesap boşsa moda kendiliğinden dönülür (olmazsa uç kendi kapısında reddeder)."""
    if not request.app.state.v25_execution.get("manual_hedge"):
        return
    try:
        await v25_manual_hedge(request, ManualHedgeRequest(enabled=False))
    except (HTTPException, LiveExchangeError):
        return


async def ensure_manual_hedge(request: Request) -> None:
    """Hedge ayarı yok: hesap ve botlar boştayken ilk manuel emirde kendiliğinden açılır."""
    state = request.app.state.v25_execution
    if (state.get("manual_hedge") and (state.get("snapshot") or {}).get("hedge_mode") is not False) or any(isinstance(plan, dict) and live_plan_is_active(plan) for plan in state.get("plans", {}).values()):
        return
    from .demo_manual import _farmer_running
    if _farmer_running(request.app, "live_farmer_runner", "live_farmer_registry"):
        return
    try:
        await v25_manual_hedge(request, ManualHedgeRequest(enabled=True))
    except (HTTPException, LiveExchangeError):
        return
    except Exception as exc:  # noqa: BLE001 - mod denemesi emri düşürmez; emrin kendi kapıları modu yeniden denetler
        logger.warning("MANUAL_HEDGE_AUTO_FAILED type=%s", type(exc).__name__)


@router.post("/ticket/open")
async def v25_ticket_open(request: Request, body: ManualLiveOrderRequest) -> dict[str, Any]:
    """MetaTrader tarzı: coinde işlem yoksa normal emir açar; aynı yönde işlem varsa ayrı bir işlem olarak ekler.

    Borsada pozisyon tek kalır; stop ve hedef emirleri tüm işlemler için ortaktır ve borsada gerçek emirdir."""
    owner = execution_owner(request)
    await require_confirmation_or_one_click(request, owner, body.confirmation, "CANLI EMİR GÖNDER", "Canlı manuel emir için CANLI EMİR GÖNDER yazın.")
    state = request.app.state.v25_execution
    symbol = normalize_symbol(body.symbol)
    await ensure_manual_hedge(request)
    side = body.direction if state.get("manual_hedge") else None
    plan, problem = _ticket_plan_for_symbol(state, symbol, side)
    if plan is not None and str(plan.get("status") or "").upper() != PENDING_ENTRY_STATUS:
        # Kapanışı henüz işlenmemiş eski kayıt yeni işlemi engellemesin: borsada pozisyon yoksa normal emir akışı çalışır
        # (o akış borsadaki açık emir/pozisyonları ayrıca denetler).
        try:
            exchange_position = await live_plan_position(plan_client(client_for(request.app, request), plan), symbol)
        except LiveExchangeError as exc:
            raise safe_exchange_error(exc) from exc
        if exchange_position is None:
            plan, problem = None, None
    if plan is None:
        return {**(await v25_order(request, body)), "added": False}
    if problem:
        raise HTTPException(409, problem)
    if plan.get("direction") != body.direction:
        side = "Long" if plan.get("direction") == "LONG" else "Short"
        raise HTTPException(409, f"Bu coinde açık {side} işlemler var; ters yönde işlem için önce onları kapat.")
    if body.order_type != "MARKET":
        raise HTTPException(422, "Aynı coinde ek işlemler piyasa emriyle açılır.")
    daily_problem = manual_daily_loss_problem(state, live_daily_metrics(state).get("realized_pnl"), (state.get("snapshot") or {}).get("unrealized_pnl"))
    if daily_problem:
        raise HTTPException(409, daily_problem)
    await auto_authorize_manual(request)
    async with position_guard(state, symbol):
        plan = state.get("plans", {}).get(plan["id"])
        add_client = plan_client(client_for(request.app, request), plan)
        try:
            # Ek işlem de piyasa emridir: gönderilmeden hemen önce ekranda görülen fiyat doğrulanır (emir hiç gitmez).
            await manual_price_guard(add_client, symbol, body.direction, body.seen_price, body.max_slippage_pct)
            result = await manual_add_to_position(add_client, state, plan, margin_usdt=body.margin_usdt)
        except ManualPlanActionError as exc:
            persist_state(state)
            raise HTTPException(exc.http_status, str(exc)) from exc
        except LiveExchangeError as exc:
            persist_state(state)
            raise safe_exchange_error(exc) from exc
        add_event(state, "MANUAL_TICKET_OPEN", f"{symbol} ayrı işlem eklendi.", actor=owner["id"], plan_id=plan["id"] if plan else None)
        persist_state(state)
    try:
        added_price = float(((result.get("ticket") or {}).get("entry_price")) or 0) or None
    except (TypeError, ValueError):
        added_price = None
    return {"ok": True, "added": True, **result, "plan": plan, "fill": fill_report(body.direction, body.seen_price, added_price)}


@router.post("/ticket/close")
async def v25_ticket_close(request: Request, body: TicketCloseRequest) -> dict[str, Any]:
    """Aynı coindeki işlemlerden birini kapatır (reduce-only). Kalan işlemler ve borsadaki stop/hedef yerinde kalır."""
    user = execution_owner(request)
    await require_confirmation_or_one_click(request, user, body.confirmation, "CANLI POZİSYONU KAPAT", "Kapatmak için CANLI POZİSYONU KAPAT yazın.")
    state = request.app.state.v25_execution
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        plan = state.get("plans", {}).get(body.plan_id)
        try:
            result = await manual_close_ticket(plan_client(client_for(request.app, request), plan), state, plan, body.ticket_id)
        except ManualPlanActionError as exc:
            persist_state(state)
            raise HTTPException(exc.http_status, str(exc)) from exc
        except LiveExchangeError as exc:
            persist_state(state)
            raise safe_exchange_error(exc) from exc
        add_event(state, "MANUAL_TICKET_CLOSE", "Tek işlem kapatıldı.", actor=user["id"], plan_id=body.plan_id, ticket_id=body.ticket_id)
        await sync_ticket_orders(client_for(request.app, request), state, plan)
        persist_state(state)
    return {"ok": True, **result, "plan": plan}


class TicketProtectionRequest(BaseModel):
    plan_id: str = Field(min_length=1, max_length=64)
    ticket_id: str = Field(pattern=r"^t[0-9]{1,4}$")
    stop_loss: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    take_profit: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    confirmation: str = Field(default="", max_length=64)


async def manual_ticket_protection(client: BinanceLiveClient, state: dict[str, Any], plan: dict[str, Any] | None,
                                   ticket_id: str, stop_loss: float | None, take_profit: float | None) -> None:
    """Tek işleme kendi miktarı kadar Stop/Hedef koyar; pozisyonun ana Stop'u aynen kalır."""
    _manual_plan_guard(state, plan)
    assert plan is not None
    symbol, direction = plan["symbol"], plan["direction"]
    async with ticket_protection.lock_for(plan):
        position = await live_plan_position(client, symbol)
        if position is None or position["direction"] != direction:
            raise ManualPlanActionError("Borsada bu plana ait açık pozisyon doğrulanamadı.", http_status=409)
        rules = await live_symbol_rules(client, symbol, "MARKET")
        manual_tickets.reconcile(plan, position["quantity"], position["entry_price"], now=now_iso(), step=rules["step"])
        prices = {kind: None if value is None else round_tick(Decimal(str(value)), rules["tick"])
                  for kind, value in (("stop", stop_loss), ("tp", take_profit))}
        current = (plan.get("ticket_orders") or {}).get(ticket_id) or {}
        changed = {kind: price for kind, price in prices.items()
                   if price is not None and Decimal(str((current.get(kind) or {}).get("price") or 0)) != price}
        try:
            ticket_protection.check_prices(direction, Decimal(str(position["mark_price"])), changed.get("stop"), changed.get("tp"))
            await ticket_protection.set_ticket(client, plan, ticket_id, prices)
        except ticket_protection.TicketProtectionError as exc:
            raise ManualPlanActionError(str(exc), http_status=409) from exc
        finally:
            persist_state(state)


@router.post("/ticket/protection")
async def v25_ticket_protection(request: Request, body: TicketProtectionRequest) -> dict[str, Any]:
    user = execution_owner(request)
    await require_confirmation_or_one_click(request, user, body.confirmation, "KORUMAYI GÜNCELLE", "Değiştirmek için KORUMAYI GÜNCELLE yazın.")
    state = request.app.state.v25_execution
    async with position_guard(state, _plan_symbol(state, body.plan_id)):
        plan = state.get("plans", {}).get(body.plan_id)
        try:
            await manual_ticket_protection(plan_client(client_for(request.app, request), plan), state, plan,
                                           body.ticket_id, body.stop_loss, body.take_profit)
        except ManualPlanActionError as exc:
            raise HTTPException(exc.http_status, str(exc)) from exc
        except LiveExchangeError as exc:
            raise safe_exchange_error(exc) from exc
        add_event(state, "MANUAL_TICKET_PROTECTION_SET", "Tek işlemin Stop/Hedefi güncellendi.", actor=user["id"], plan_id=body.plan_id, ticket_id=body.ticket_id)
        persist_state(state)
    return {"ok": True, "plan": plan}


class ManualHedgeRequest(BaseModel):
    enabled: bool


@router.post("/manual/hedge")
async def v25_manual_hedge(request: Request, body: ManualHedgeRequest) -> dict[str, Any]:
    """Hesabı Hedge / Tek Yön moduna alır. Yalnız hesapta hiç pozisyon ve emir yokken; botlar Hedge modunda çalışmaz."""
    user = execution_owner(request)
    state = request.app.state.v25_execution
    async with state["lock"]:
        if body.enabled:
            from . import original_v2_live
            if auto_session_is_active(state) or original_v2_live.running(state):
                raise HTTPException(409, "Önce otomatik işlemi / botu durdur.")
            if combined_reserved_risk(request.app, live_reservation_owner(state, request), owner=True).get("count"):
                raise HTTPException(409, "Önce çalışan Grid / DCA / Farmer botlarını durdur.")
        if any(isinstance(plan, dict) and live_plan_is_active(plan) for plan in state.get("plans", {}).values()):
            raise HTTPException(409, "Önce açık işlemleri ve bekleyen emirleri kapat.")
        try:
            client = client_for(request.app, request)
            snapshot = await account_snapshot(client)
            if any(snapshot.get(key) for key in ("positions", "open_orders", "open_algo_orders")):
                raise HTTPException(409, "Binance hesabında açık pozisyon veya emir var; mod değiştirilemez.")
            if bool(snapshot.get("hedge_mode")) != body.enabled:
                try:
                    await client.signed("POST", "/fapi/v1/positionSide/dual", {"dualSidePosition": "true" if body.enabled else "false"})
                except LiveExchangeError as exc:
                    if exc.exchange_code != -4059:  # zaten istenen modda
                        raise
            update_account_snapshot(state, await account_snapshot(client))
        except LiveExchangeError as exc:
            persist_state(state)
            raise safe_exchange_error(exc) from exc
        state["manual_hedge"] = body.enabled
        add_event(state, "MANUAL_HEDGE", "Hedge modu açıldı." if body.enabled else "Hedge modu kapatıldı.", actor=user["id"])
        persist_state(state)
    return {"ok": True, "manual_hedge": body.enabled}


@router.post("/emergency")
async def v25_emergency(request: Request, body: EmergencyRequest) -> dict[str, Any]:
    user = execution_owner(request)
    if body.confirmation.strip().upper() != "CANLI ACİL DURDUR":
        raise HTTPException(422, "Acil işlem için CANLI ACİL DURDUR yazın.")
    state = request.app.state.v25_execution
    async with state["lock"]:
        return await _emergency_stop_locked(request, user, body)


async def _emergency_stop_locked(
    request: Request, user: dict[str, Any], body: EmergencyRequest,
) -> dict[str, Any]:
    state = request.app.state.v25_execution
    lock_live_execution(state, "MANUAL_EMERGENCY_STOP")
    cancelled_orders = cancelled_algos = closed = 0
    try:
        client = client_for(request.app, request)
        confirmed_plans = [
            plan for plan in state.get("plans", {}).values()
            if isinstance(plan, dict) and live_plan_can_mutate(plan)
        ]
        snapshot = await account_snapshot(client)
        owned_algo_ids = {
            str(row.get("client_algo_id") or "")
            for plan in confirmed_plans
            for row in owned_protection_rows(plan, snapshot.get("open_algo_orders", []))
        }
        owned_order_ids = {
            str(value)
            for plan in confirmed_plans
            for value in [
                plan.get("entry_client_order_id"),
                *(plan.get("close_client_order_ids") or []),
            ]
            if value
        }
        for row in snapshot.get("open_orders", []):
            client_order_id = str(row.get("client_order_id") or "")
            if client_order_id.startswith(LIVE_CLIENT_PREFIX) and client_order_id in owned_order_ids:
                try:
                    await client.signed("DELETE", "/fapi/v1/order", {"symbol": row["symbol"], "orderId": row["order_id"]})
                    cancelled_orders += 1
                except LiveExchangeError:
                    pass
        unverified: list[str] = []
        settled_symbols: set[tuple[str, str | None]] = set()
        unverified_keys: set[tuple[str, str | None]] = set()
        if body.close_tracked_positions:
            # Önce pozisyon kapatılır ve BORSADAN doğrulanır; koruma (stop/hedef) emirleri yalnız kapanışı doğrulanan
            # sembolde iptal edilir. Kapanış doğrulanamazsa koruma yerinde kalır, pozisyon stopsuz bırakılmaz.
            groups: dict[tuple[str, str | None], list[dict[str, Any]]] = {}
            for plan in state.get("plans", {}).values():
                if (
                    live_plan_can_mutate(plan)
                    and plan.get("symbol")
                    and plan.get("status") not in {"KAPANDI", "İPTAL", "ACİL DURDURULDU"}
                ):
                    groups.setdefault((str(plan["symbol"]), hedge_side(plan)), []).append(plan)
            for (symbol, side), group in groups.items():
                lead = group[0]
                own = plan_client(client, lead)
                close_intent = f"emergency-close-{lead['id']}"
                close_client_id = client_id_for("CLOSE", close_intent)
                close_ids = lead.setdefault("close_client_order_ids", [])
                if close_client_id not in close_ids:
                    close_ids.append(close_client_id)
                lead["close_reason"] = close_reason_for_intent(close_intent)
                persist_state(state)
                close_result = None
                try:
                    close_result = await close_tracked_symbol(own, symbol, close_intent)
                except (LiveExchangeError, BinanceDemoError) as exc:
                    logger.warning("EMERGENCY_CLOSE_FAILED symbol=%s error=%s", symbol, type(exc).__name__)
                flat = await verify_symbol_flat(own, symbol)
                if flat is not True:
                    unverified.append(symbol)
                    unverified_keys.add((symbol.upper(), side))
                    for plan in group:
                        plan["emergency_close_unverified_at"] = now_iso()
                    continue
                settled_symbols.add((symbol.upper(), side))
                if close_result:
                    closed += 1
                    if close_result.get("orderId"):
                        order_id = int(close_result["orderId"])
                        known = lead.setdefault("exchange_order_ids", [])
                        if order_id not in known:
                            known.append(order_id)
                for plan in group:
                    plan.pop("emergency_close_unverified_at", None)
                    cancelled_algos += await cancel_owned_algos_for_symbol(own, algos_for_plan(snapshot.get("open_algo_orders", []), plan), plan)
        for row in snapshot.get("open_algo_orders", []):
            symbol = str(row.get("symbol") or "").upper()
            key = (symbol, hedge_side(row))
            if key in settled_symbols or key in unverified_keys:
                continue
            if str(row.get("client_algo_id") or "") in owned_algo_ids:
                try:
                    await client.signed("DELETE", "/fapi/v1/algoOrder", {"symbol": row["symbol"], "algoId": row["algo_id"]})
                    cancelled_algos += 1
                except LiveExchangeError:
                    pass
        for plan in state.get("plans", {}).values():
            if (
                live_plan_can_mutate(plan)
                and plan.get("status") not in {"KAPANDI", "İPTAL"}
                and not plan.get("emergency_close_unverified_at")
            ):
                plan["status"] = "ACİL DURDURULDU"
        state["emergency"] = {"active": True, "triggered_at": now_iso(), "reason": "Kullanıcı canlı acil durdurma komutu"}
        add_event(state, "LIVE_EMERGENCY", f"{cancelled_orders} giriş, {cancelled_algos} koruma iptal; {closed} tracked pozisyon kapanış emri.", actor=user["id"])
        if unverified:
            add_event(state, "LIVE_EMERGENCY_UNVERIFIED", f"Kapanış borsadan doğrulanamadı: {', '.join(unverified)}. Koruma emirleri yerinde bırakıldı.", actor=user["id"])
        persist_state(state)
        if unverified:
            raise HTTPException(502, f"Acil durdurma: {', '.join(unverified)} pozisyonunun kapandığı borsadan doğrulanamadı. Koruma emirleri yerinde bırakıldı. Borsa ekranından pozisyonu kontrol et.")
        return {"ok": True, "cancelled_bot_orders": cancelled_orders, "cancelled_bot_algos": cancelled_algos, "closed_tracked_positions": closed, "armed": False, "unverified_symbols": []}
    except (LiveExchangeError, BinanceDemoError) as exc:
        raise safe_exchange_error(exc) from exc


@router.post("/emergency/clear")
async def v25_emergency_clear(request: Request, body: EmergencyClearRequest) -> dict[str, Any]:
    user = execution_owner(request)
    state = request.app.state.v25_execution
    pending = state.get("emergency_clear_pending")
    continuing = bool(
        body.force_after_warning
        and isinstance(pending, dict)
        and pending.get("user_id") == user["id"]
        and float(pending.get("expires") or 0) > time.time()
    )
    if body.force_after_warning and not continuing:
        raise HTTPException(409, "Onay süresi doldu. Kilidi kaldırmayı 2FA koduyla yeniden başlat.")
    if not continuing:
        from .exchange_connections import _require_live_mfa
        await _require_live_mfa(request, user, body.totp_code)
    if body.confirmation.strip().upper() != "ACİL DURDURMAYI KALDIRIYORUM":
        raise HTTPException(422, "Emergency kaldırma için ACİL DURDURMAYI KALDIRIYORUM yazın.")
    async with state["lock"]:
        return await _clear_emergency_locked(request, user, state, force=continuing)


EMERGENCY_CLEAR_PENDING_SECONDS = 120


async def _clear_emergency_locked(
    request: Request, user: dict[str, Any], state: dict[str, Any], force: bool = False,
) -> dict[str, Any]:
    emergency = state.get("emergency") if isinstance(state.get("emergency"), dict) else {}
    if emergency.get("active") is not True:
        raise HTTPException(409, "Aktif emergency kilidi yok.")
    if state.get("reconciliation_required") or state.get("execution_state") == "UNKNOWN":
        # Kullanıcıya ayrı bir "kurtarma kontrolü" adımı yaptırmak yerine, 2FA'yla gelen bu istekte
        # hesabı taze doğrularız; temiz çıkarsa kilit kendiliğinden kalkar, çıkmazsa kalır.
        try:
            await reconcile(request.app, credentials=live_credentials_status(request)[:2])
        except (LiveExchangeError, BinanceDemoError) as exc:
            raise safe_exchange_error(exc) from exc
        emergency = state.get("emergency") if isinstance(state.get("emergency"), dict) else {}
        if emergency.get("active") is not True:
            return {"ok": True, "emergency": False, "execution_state": state.get("execution_state"), "armed": False}
        if state.get("reconciliation_required") or state.get("execution_state") == "UNKNOWN":
            blockers = reconciliation_blockers(state)
            if force:
                # Kullanıcı engelleri gördü ve açıkça onayladı. Pozisyonlara/emirlere dokunulmaz; yalnız acil durdurma bayrağı kalkar,
                # canlı yürütme kilitli kalır (yeniden ARM gerekir). Denetim için olay yazılır.
                add_event(state, "LIVE_EMERGENCY_FORCE_CLEARED", "Kullanıcı uyarılara rağmen acil durdurmayı kaldırdı. Engeller: " + ("; ".join(blockers) or "belirtilmedi"), actor=user["id"], blockers=blockers[:12])
                state.pop("emergency_clear_pending", None)
            else:
                state["emergency_clear_pending"] = {"user_id": user["id"], "expires": time.time() + EMERGENCY_CLEAR_PENDING_SECONDS, "blockers": blockers[:12]}
                detail = (" Sebep: " + "; ".join(blockers) + ".") if blockers else ""
                raise HTTPException(409, "Hesap doğrulaması temiz çıkmadı; açık pozisyon/emir ya da belirsiz işlem var. Önce onları kontrol edin." + detail)
    active_plans = [
        plan for plan in state.get("plans", {}).values()
        if isinstance(plan, dict) and live_plan_can_mutate(plan)
        and str(plan.get("status") or "").upper() not in {"KAPANDI", "İPTAL", "ACİL DURDURULDU", "CLOSED", "CANCELLED"}
    ]
    if active_plans:
        raise HTTPException(409, "Açık V25 planları kapanmadan emergency kaldırılamaz.")
    try:
        snapshot = await account_snapshot(client_for(request.app, request))
    except (LiveExchangeError, BinanceDemoError) as exc:
        raise safe_exchange_error(exc) from exc
    owned_open_orders = [
        row for row in [*snapshot.get("open_orders", []), *snapshot.get("open_algo_orders", [])]
        if any(str(row.get(key) or "").startswith(LIVE_CLIENT_PREFIX) for key in ("client_order_id", "client_algo_id"))
    ]
    if owned_open_orders:
        raise HTTPException(409, "Açık V25 emirleri varken emergency kaldırılamaz.")
    state["emergency"] = {"active": False, "triggered_at": emergency.get("triggered_at"), "reason": "MANUAL_EMERGENCY_CLEARED"}
    state["execution_state"] = "LOCKED"
    state["reconciliation_required"] = False
    state["real_trading_locked"] = True
    state["armed_until"] = 0.0
    state["live_auto_trade"] = False
    state.setdefault("auto", {}).update({"enabled": False, "session_until": 0.0})
    add_event(state, "LIVE_EMERGENCY_CLEARED", "Emergency temizlendi; canlı yürütme kilidi korunuyor.", actor=user["id"])
    state.pop("emergency_clear_pending", None)
    persist_state(state)
    return {"ok": True, "emergency": False, "execution_state": "LOCKED", "armed": False, "forced": bool(force)}
