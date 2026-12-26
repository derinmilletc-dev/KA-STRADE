"""Payment-aware request proof; the existing Stripe calculator stays unchanged."""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from asyncpg import PostgresError, UndefinedTableError
from fastapi import HTTPException, Request

from .binance_manual_payments import plan_for_amount
from .subscription_core import entitlement_snapshot, parse_datetime

# Ücretli planlar (gerçek emir hakkı verenler). Binance elle ödemede plan, ödenen tutardan çıkar.
PAID_PLANS = frozenset({"MASTER_MODE", "SMART_TRADE"})
# AI Analist günlük analiz hakkı: ücretli plan 40, deneme/ücretsiz 7. Yalnız OWNER sınırsızdır.
ANALYST_PAID_DAILY = 40  # MASTER TRADE
ANALYST_SMART_TRADE_DAILY = 25
SMART_TRADE_FEATURES = ["Manuel işlem (Demo ve Canlı)", "KAIS Rehber", "KAIS AI asistanı", "Analiz Stüdyosu", "AI Analist ve Scanner", "Stop, hedef ve pozisyon koruması", "Grid işlemleri", "Demo hesapta tüm stratejiler", "7/24 destek", "30 günlük erişim", "Elle yenileme"]

logger = logging.getLogger(__name__)


class MissingFreeTrialSchema(RuntimeError):
    pass


def enabled() -> bool:
    value = os.getenv("BINANCE_MANUAL_ACCESS_ENABLED", "false").strip().lower()
    if value not in {"true", "false", "1", "0"}:
        raise HTTPException(503, "Binance üyelik ayarı doğrulanamadı.")
    return value in {"true", "1"}


@dataclass(frozen=True)
class EntitlementProof:
    user_id: str
    auth_version: int
    subscription: dict[str, Any]
    expires_at: datetime | None = None
    error: bool = False
    error_code: str | None = None


def stripe_subscription(state: dict[str, Any], user_id: str) -> dict[str, Any]:
    return entitlement_snapshot(state, user_id)


def access(subscription: dict[str, Any], user: dict[str, Any]) -> dict[str, Any]:
    owner = user.get("role") == "OWNER"
    premium = owner or bool(subscription.get("master_trade_access"))
    free_trial = subscription.get("mode") == "FREE_TRIAL"
    paid = owner or bool(subscription.get("master_trade_access") and subscription.get("plan") in PAID_PLANS
                         and subscription.get("status") in {"ACTIVE", "PAST_DUE"})
    # Smart Trade: canlıda yalnız elle işlem; Kais'in CANLI otomatik stratejileri kapalı (demo stratejiler serbest).
    smart_trade = subscription.get("plan") == "SMART_TRADE" and not owner
    result = {
        "isAdmin": owner, "canAccessMasterTrade": True, "isPremium": premium,
        "canExecuteMasterTrade": premium,
        "entitlements": {**subscription.get("entitlements", {}), "canExecuteMasterTrade": premium,
                         "unlimitedAnalyst": owner,
                         "analystDailyLimit": None if owner else ((ANALYST_SMART_TRADE_DAILY if smart_trade else ANALYST_PAID_DAILY) if premium and not free_trial else None),
                         "canUseAutomation": not smart_trade},
    }
    from .free_trial import enabled as trial_enabled
    if enabled() or free_trial or trial_enabled():
        # Ücretli üyelik (Binance) veya deneme açıkken KAIS AI yalnız aktif deneme ya da ücretli planla
        # (Smart Trade, Master Trade) kullanılır; planı olmayan üye kullanamaz.
        result["assistantAllowed"] = premium
    if free_trial or trial_enabled():
        # Aktif deneme üyeleri de asistanı (sesli dahil) kullanır; günlük hakları assistant_api içinde kısıtlanır.
        result.update(canExecuteLive=paid, assistantAllowed=premium, freeTrial=free_trial)
        result["entitlements"]["canExecuteLive"] = paid
    from . import live_access, live_registry
    if live_registry.enabled():
        live = owner or live_access.entitled(subscription)
        result["canExecuteLive"] = live
        result["entitlements"]["canExecuteLive"] = live
        # Deneme üyesi: yalnız elle canlı işlem (günde 5 yeni pozisyon); otomatik canlı stratejiler kapalıdır.
        manual = live or live_access.trial_manual(subscription)
        result["canExecuteLiveManual"] = manual
        result["entitlements"]["canExecuteLiveManual"] = manual
        result["liveTrialDailyLimit"] = live_access.TRIAL_LIVE_DAILY_LIMIT if (manual and not live) else None
    return result


async def resolve(conn: Any, state: dict[str, Any], user_id: str) -> dict[str, Any]:
    """Valid Stripe rights never depend on availability of the Binance tables."""
    original = stripe_subscription(state, user_id)
    if original["master_trade_access"]:
        return original
    from .free_trial import current, enabled as trial_enabled, snapshot
    trial = None
    if trial_enabled():
        if conn is None:
            raise HTTPException(503, "Deneme kaydı doğrulanamadı.")
        try:
            trial = await current(conn, user_id)
        except UndefinedTableError:
            logger.warning("Free trial entitlement lookup failed type=UndefinedTableError")
            raise MissingFreeTrialSchema from None
        except (PostgresError, OSError, RuntimeError) as exc:
            logger.warning("Free trial entitlement lookup failed type=%s", type(exc).__name__)
            raise HTTPException(503, "Deneme kaydı doğrulanamadı.") from None
    if not enabled():
        # Kripto (NOWPayments) üyeliği, Binance elle ödeme ayarından bağımsız açılır.
        from . import nowpayments_payments as nowpay
        if conn is not None and nowpay.enabled():
            np_row = await nowpay.active_period(conn, user_id)
            if np_row is not None:
                return nowpayments_snapshot(original, np_row, user_id)
        return snapshot(original, trial)
    if conn is None:
        raise HTTPException(503, "Binance üyelik kaydı doğrulanamadı.")
    try:
        row = await conn.fetchrow(
            """SELECT p.user_id,p.period_start,p.period_end,p.payment_request_id,
                 r.user_id AS payment_user_id,r.status,r.amount,r.currency,r.method,r.decided_by,r.decided_at
               FROM binance_manual_periods p
               JOIN binance_manual_payment_requests r ON r.id=p.payment_request_id
               JOIN commercial_auth_users u ON u.user_id=p.user_id
               WHERE p.user_id=$1 AND r.user_id=$1 AND r.status='approved' AND r.erased_at IS NULL
                 AND p.revoked_at IS NULL AND p.period_start <= clock_timestamp()
                 AND p.period_end > clock_timestamp() AND u.security->'active'='true'::jsonb
                 AND u.security->'email_verified'='true'::jsonb
                 AND NOT EXISTS (SELECT 1 FROM commercial_erased_users e WHERE e.user_hash =
                   encode(sha256(convert_to(p.user_id,'UTF8')),'hex'))
               ORDER BY p.period_end DESC,p.payment_request_id LIMIT 1""", user_id,
        )
    except (PostgresError, OSError, RuntimeError) as exc:
        logger.warning("Binance entitlement lookup failed type=%s", type(exc).__name__)
        raise HTTPException(503, "Binance üyelik kaydı doğrulanamadı.") from None
    from . import nowpayments_payments as nowpay
    np_row = await nowpay.active_period(conn, user_id)
    if np_row is not None:
        np_end = parse_datetime(np_row.get("period_end"))
        binance_end = parse_datetime(row.get("period_end")) if row is not None else None
        if binance_end is None or (np_end is not None and np_end > binance_end):
            return nowpayments_snapshot(original, np_row, user_id)
    if row is None:
        return snapshot(original, trial)
    start, end = parse_datetime(row.get("period_start")), parse_datetime(row.get("period_end"))
    decided = parse_datetime(row.get("decided_at"))
    now = datetime.now(timezone.utc)
    if (row.get("user_id") != user_id or row.get("payment_user_id") != user_id or row.get("status") != "approved"
            or plan_for_amount(row.get("amount")) is None or row.get("currency") != "USDT" or row.get("method") != "binance_manual"
            or not row.get("decided_by") or decided is None or decided > now or start is None or end is None
            or end - start != timedelta(days=30) or not start <= now < end):
        logger.warning("Binance entitlement record failed validation")
        raise HTTPException(503, "Binance üyelik kaydı doğrulanamadı.")
    plan = plan_for_amount(row.get("amount")) or "MASTER_MODE"
    smart = plan == "SMART_TRADE"
    return {
        **original, "status": "ACTIVE", "plan": plan, "master_trade_access": True,
        "trial_start": None, "trial_end": None, "current_period_start": start.isoformat(),
        "current_period_end": end.isoformat(), "next_payment_amount": None, "currency": "USDT",
        "features": SMART_TRADE_FEATURES if smart else ["Master Trade access", "30 günlük erişim", "Elle yenileme"],
        "entitlements": {"canAccessMasterTrade": True, **({"canUseAutomation": False} if smart else {})}, "mode": "BINANCE_MANUAL",
        "cancel_at_period_end": True, "cancelAtPeriodEnd": True, "grace_until": None,
    }


def nowpayments_snapshot(original: dict[str, Any], row: Any, user_id: str) -> dict[str, Any]:
    """Kripto (NOWPayments) ödemesinin verdiği dönem; kalan sistem için Binance elle üyelikle aynı biçimde görünür."""
    start, end = parse_datetime(row.get("period_start")), parse_datetime(row.get("period_end"))
    now = datetime.now(timezone.utc)
    plan = row.get("plan")
    if (row.get("user_id") != user_id or row.get("payment_user_id") != user_id or row.get("status") != "finished"
            or plan not in PAID_PLANS or start is None or end is None
            or end - start != timedelta(days=30) or not start <= now < end):
        logger.warning("NOWPayments entitlement record failed validation")
        raise HTTPException(503, "Kripto üyelik kaydı doğrulanamadı.")
    smart = plan == "SMART_TRADE"
    return {
        **original, "status": "ACTIVE", "plan": plan, "master_trade_access": True,
        "trial_start": None, "trial_end": None, "current_period_start": start.isoformat(),
        "current_period_end": end.isoformat(), "next_payment_amount": None, "currency": "USD",
        "features": SMART_TRADE_FEATURES if smart else ["Master Trade access", "30 günlük erişim", "Elle yenileme"],
        "entitlements": {"canAccessMasterTrade": True, **({"canUseAutomation": False} if smart else {})}, "mode": "BINANCE_MANUAL",
        "payment_method": "nowpayments",
        "cancel_at_period_end": True, "cancelAtPeriodEnd": True, "grace_until": None,
    }


async def prepare(request: Request, user: dict[str, Any]) -> EntitlementProof:
    state = request.app.state.v22_commercial["state"]
    original = stripe_subscription(state, user["id"])
    snapshot = original
    failed = False
    error_code = None
    try:
        from .free_trial import enabled as trial_enabled
        if not original["master_trade_access"] and user.get("role") != "OWNER" and (enabled() or trial_enabled()):
            pool = getattr(request.app.state, "db_pool", None)
            if pool is None:
                raise HTTPException(503, "Binance üyelik kaydı doğrulanamadı.")
            async with pool.acquire() as conn:
                snapshot = await resolve(conn, state, user["id"])
    except MissingFreeTrialSchema:
        logger.warning("Member entitlement unavailable type=MissingFreeTrialSchema; Binance access denied")
        failed = True
        error_code = "FREE_TRIAL_SCHEMA_MISSING"
    except (HTTPException, PostgresError, OSError, RuntimeError) as exc:
        logger.warning("Member entitlement unavailable type=%s; Binance access denied", type(exc).__name__)
        failed = True
    proof = EntitlementProof(user["id"], int(user.get("auth_version", 1)), snapshot,
                             parse_datetime(snapshot.get("current_period_end")) if snapshot.get("master_trade_access") and snapshot.get("mode") in {"BINANCE_MANUAL", "FREE_TRIAL"} else None,
                             failed, error_code)
    request.state.member_entitlement_proof = proof
    return proof


def subscription_for_request(request: Request, user: dict[str, Any]) -> dict[str, Any]:
    proof = getattr(request.state, "member_entitlement_proof", None)
    if isinstance(proof, EntitlementProof):
        if proof.user_id != user["id"] or proof.auth_version != int(user.get("auth_version", 1)):
            raise HTTPException(503, "Üyelik sahipliği doğrulanamadı.")
        if proof.error:
            raise HTTPException(503, "Üyelik yetkisi doğrulanamadı.")
        if proof.expires_at is not None and proof.expires_at <= datetime.now(timezone.utc):
            if proof.subscription.get("mode") == "FREE_TRIAL":
                return {**proof.subscription,"master_trade_access":False,"status":"EXPIRED"}
            raise HTTPException(403, "Binance üyelik süresi doldu.")
        return dict(proof.subscription)
    original = stripe_subscription(request.app.state.v22_commercial["state"], user["id"])
    from .free_trial import enabled as trial_enabled
    if original["master_trade_access"] or user.get("role") == "OWNER" or not (enabled() or trial_enabled()):
        return original
    raise HTTPException(503, "Üyelik yetkisi doğrulanamadı.")


async def admin_target_subscription(request: Request, user: dict[str, Any]) -> dict[str, Any]:
    """Subscription of an account an OWNER inspects.

    The request-scoped proof is prepared for the *caller*; checking it against another user always
    failed with "Üyelik sahipliği doğrulanamadı". This mirrors prepare()'s source selection but never
    reads or writes that proof, and uses the same per-user lookup as /admin/overview.
    """
    state = request.app.state.v22_commercial["state"]
    original = stripe_subscription(state, user["id"])
    from .free_trial import enabled as trial_enabled
    if original["master_trade_access"] or user.get("role") == "OWNER" or not (enabled() or trial_enabled()):
        return original
    pool = getattr(request.app.state, "db_pool", None)
    if pool is None:
        raise HTTPException(503, "Kullanıcı üyeliği doğrulanamadı.")
    async with pool.acquire() as conn:
        return await target_subscription(conn, state, user["id"])


def access_for_request(request: Request, user: dict[str, Any]) -> dict[str, Any]:
    return access(subscription_for_request(request, user), user)


def public_account_entitlement(request: Request, user: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any], bool]:
    proof = getattr(request.state, "member_entitlement_proof", None)
    if not isinstance(proof, EntitlementProof) or not proof.error:
        subscription = subscription_for_request(request, user)
        return subscription, access(subscription, user), True
    if proof.error_code != "FREE_TRIAL_SCHEMA_MISSING":
        subscription_for_request(request, user)
        raise HTTPException(503, "Üyelik yetkisi doğrulanamadı.")
    if proof.user_id != user["id"] or proof.auth_version != int(user.get("auth_version", 1)):
        raise HTTPException(503, "Üyelik sahipliği doğrulanamadı.")
    subscription = stripe_subscription(request.app.state.v22_commercial["state"], user["id"])
    rights = access(subscription, user)
    rights.update(isPremium=False, canExecuteMasterTrade=False, canExecuteLive=False, canExecuteLiveManual=False,
                  assistantAllowed=False, freeTrial=False)
    rights["entitlements"] = {
        **rights.get("entitlements", {}),
        "canExecuteMasterTrade": False,
        "canExecuteLive": False,
        "unlimitedAnalyst": False,
        "analystDailyLimit": None,
    }
    return subscription, rights, False


async def target_subscription(conn: Any, state: dict[str, Any], user_id: str) -> dict[str, Any]:
    from .free_trial import enabled as trial_enabled
    if not (enabled() or trial_enabled()):
        return stripe_subscription(state, user_id)
    try:
        rows = await conn.fetch(
            """SELECT user_id,plan,status,current_period_start,current_period_end,trial_start,trial_end,
                 grace_until,updated_at,cancel_at_period_end FROM subscriptions WHERE user_id=$1""", user_id,
        )
    except (PostgresError, OSError, RuntimeError) as exc:
        logger.warning("Target entitlement lookup failed type=%s", type(exc).__name__)
        raise HTTPException(503, "Kullanıcı üyeliği doğrulanamadı.") from None
    canonical = {"subscriptions": [
        {key: value.isoformat() if isinstance(value, datetime) else value for key, value in dict(row).items()}
        for row in rows
    ]}
    return await resolve(conn, canonical, user_id)
