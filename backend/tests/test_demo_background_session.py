"""Kullanıcı uygulamada değilken Demo Kais Long'un durmasına yol açan her durum için regresyon."""
import asyncio
import time
from types import SimpleNamespace

import pytest

from app import binance_demo as demo
from app import demo_background as bg
from app import demo_kais_long as kais
from app import exchange_connections as vault
from app import original_v2_demo_execution as execution
from app import v21_demo
from app.strategies.original_v2_demo import STRATEGY_ID

USER, SID = "user-1", "bot-session"


def auto(**changes):
    return {"enabled": True, "user_confirmed": True, "strategy_id": STRATEGY_ID, "twin_session_until": time.time() + 7200,
            "twin_session_hours": 24, "twin_risk_percent": 2.0, "twin_leverage": 5,
            bg.GRANT: {"sid": SID, "auth_version": 3}, **changes}


class Pool:
    """Kalıcı depo: bot kaydı, demo kaydı, hesap sürümü ve Demo anahtarı."""

    def __init__(self, snapshot, version=3, key=True):
        self.snapshot, self.version, self.key = snapshot, version, key

    async def fetch(self, sql, *args):
        until = (self.snapshot.get("auto_grant") or {}).get("twin_session_until", 0)
        return [{"state_key": f"v21_demo:user:{USER}"}] if until > args[0] else []

    async def fetchrow(self, sql, *args):
        if "commercial_auth_users" in sql:
            return {"auth_version": self.version, "security": {"active": True, "role": "OWNER"}}
        if "session_vault" in sql:
            return {"active": True, "user_id": USER, "encrypted_payload": b"x"} if self.key and args[0] == SID else None
        if args[0].startswith("v21_demo"):
            return {"payload": self.snapshot}
        return {"payload": {"plans": {}, "events": [], "connected": False, "armed_until": 0}}

    async def execute(self, *args):
        return None


def application(pool, demo_states=None, v21_states=None):
    app = SimpleNamespace(state=SimpleNamespace(
        binance_demo={"_user_id": "owner"}, v21_demo=v21_demo.initial_state(), http=None, db_pool=pool,
        _binance_demo_user_state=demo_states or {}, _v21_demo_user_state=v21_states or {}, v22_commercial={"state": {"users": []}},
    ))
    app.state.v21_demo["_user_id"] = "owner"
    return app


@pytest.fixture
def market(monkeypatch):
    calls = {"scan": 0, "fail": 0}

    async def account(client, **kwargs):
        return {"hedge_mode": False, "wallet_balance": 1000, "available_balance": 1000, "positions": [], "open_orders": []}

    async def universe(client, store):
        return ["BTCUSDT"]

    async def scan(*args, **kwargs):
        calls["scan"] += 1
        if calls["scan"] <= calls["fail"]:
            raise demo.BinanceDemoError("geçici veri hatası")
        return [], {}

    monkeypatch.setattr(vault, "_SESSION_META", {})
    monkeypatch.setattr(vault, "_SESSION_CACHE", {})
    monkeypatch.setattr(vault, "decrypt_credentials", lambda payload, mode: ("key", "secret"))
    monkeypatch.setattr(vault, "_row_meta", lambda row: {"active": True, "user_id": row["user_id"]})
    monkeypatch.setattr(demo, "account_snapshot", account)
    monkeypatch.setattr(kais, "resolve_universe", universe)
    monkeypatch.setattr(execution, "live_candidates", scan)
    monkeypatch.setattr(v21_demo, "persist_state", lambda state: None)
    monkeypatch.setattr(v21_demo, "market_client_for", lambda app: object())
    return calls


def run_loop(monkeypatch, app, rounds=1, start=None):
    """Döngüyü sahte saatle çalıştırır: her uyku 20 saniye ilerletir."""
    clock = {"now": start or int(time.time()) // 900 * 900 + 930.0, "left": rounds}
    real = time.time

    async def sleep(seconds):
        clock["left"] -= 1
        if clock["left"] <= 0:
            raise asyncio.CancelledError
        clock["now"] += seconds

    monkeypatch.setattr(v21_demo.asyncio, "sleep", sleep)
    monkeypatch.setattr(bg, "scan_due", (lambda due: lambda state, now: due(state, clock["now"]))(bg.scan_due))
    monkeypatch.setattr(execution, "datetime", SimpleNamespace(now=lambda tz: __import__("datetime").datetime.fromtimestamp(clock["now"], tz)))
    assert real
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(v21_demo.automation_loop(app))


def test_server_restart_resumes_bot_without_opening_the_app(monkeypatch, market):
    before = v21_demo.initial_state()
    before["auto"].update(auto())
    snapshot = v21_demo.serializable_state(before)
    app = application(Pool(snapshot))  # bellek boş: sunucu yeni açıldı, kimse siteye girmedi
    run_loop(monkeypatch, app)
    state = app.state._v21_demo_user_state[USER]
    assert state["auto"]["last_error"] is None
    assert market["scan"] == 1 and state["original_v2"]["live_like"]["last_scan"]["symbols"] == 1
    assert state["auto"]["enabled"] and state["auto"]["twin_risk_percent"] == 2.0 and state["auto"]["twin_leverage"] == 5


@pytest.mark.parametrize("changes", [
    {"enabled": False}, {"user_confirmed": False}, {"twin_session_until": 1}, {"strategy_id": None}, {bg.GRANT: None},
])
def test_stopped_or_expired_session_is_not_resumed(changes):
    state = v21_demo.initial_state()
    state["auto"].update(auto(**changes))
    payload = v21_demo.serializable_state(state)
    assert "auto_grant" not in payload
    assert v21_demo._state_from_payload(payload, USER)["auto"]["enabled"] is False


def states(**demo_changes):
    v21 = v21_demo.initial_state()
    v21["_user_id"] = USER
    v21["auto"].update(auto())
    return {USER: {"_user_id": USER, "_session_id": SID, "_auth_version": 3, "_auth_expires_at": time.time() + 999,
                   "armed_until": 0, "connected": True, "plans": {}, "events": [], **demo_changes}}, {USER: v21}


def test_login_expiry_and_other_device_do_not_stop_the_session(monkeypatch, market):
    demo_states, v21_states = states(_auth_expires_at=time.time() - 60, _session_id="other-device")
    run_loop(monkeypatch, application(Pool({}), demo_states, v21_states))
    assert market["scan"] == 1 and v21_states[USER]["auto"]["last_error"] is None


@pytest.mark.parametrize("pool,changes", [
    (Pool({}, version=4), {}),                    # şifre değişti / tüm oturumlar kapatıldı
    (Pool({}), {"_arm_revoked": True}),           # kilit elle kapatıldı / bağlantı kesildi
])
def test_revoked_account_never_scans(monkeypatch, market, pool, changes):
    demo_states, v21_states = states(**changes)
    run_loop(monkeypatch, application(pool, demo_states, v21_states), rounds=5)
    assert market["scan"] == 0


def test_failed_scan_is_retried_in_the_same_candle_and_then_runs_once(monkeypatch, market):
    market["fail"] = 2
    monkeypatch.setattr(bg, "RETRY_SECONDS", 0)
    demo_states, v21_states = states()
    run_loop(monkeypatch, application(Pool({}), demo_states, v21_states), rounds=10)
    assert market["scan"] == 3  # iki hata + bir başarı; aynı mum bir daha taranmaz
    assert v21_states[USER]["auto"]["last_error"] is None


def test_every_candle_is_scanned_for_hours(monkeypatch, market):
    demo_states, v21_states = states()
    run_loop(monkeypatch, application(Pool({}), demo_states, v21_states), rounds=45 * 8 + 1)  # 2 saat
    assert market["scan"] in {8, 9}


def test_one_bad_coin_does_not_cancel_the_scan(monkeypatch):
    class Client:
        calls = 0

        async def public_get(self, path, params):
            Client.calls += 1
            if params["symbol"] == "BADUSDT":
                raise demo.BinanceDemoError("bozuk")
            return [params["symbol"]]

    async def instant(seconds):
        return None

    monkeypatch.setattr(bg.asyncio, "sleep", instant)

    async def main():
        fetch = bg.candle_fetch(Client(), 900)
        assert await fetch("BADUSDT", "15m", 260) == []
        assert await fetch("BTCUSDT", "15m", 260) == ["BTCUSDT"]
        before = Client.calls
        assert await bg.candle_fetch(Client(), 900)("BTCUSDT", "15m", 260) == ["BTCUSDT"]
        assert Client.calls == before

    asyncio.run(main())


def test_empty_history_rejects_only_that_coin():
    from app.backtest_data import normalize_candles

    series, duplicates = normalize_candles([], "15m")
    assert not series.closed(900) and not duplicates


def test_status_sent_to_the_screen_contains_the_bots_scan(monkeypatch, market):
    """Gerçek yanıt: tarama + build_status birlikte (ekran yalnız bu yanıtı görür)."""
    from app import cockpit_demo_twin as twin
    from app import demo_manual

    demo_states, v21_states = states()
    run_loop(monkeypatch, application(Pool({}), demo_states, v21_states))
    assert market["scan"] == 1

    async def account(request):
        return {"wallet_balance": 1000, "connected": True}, None

    monkeypatch.setattr(twin, "_account", account)
    monkeypatch.setattr(demo, "state_for", lambda request: demo_states[USER])
    monkeypatch.setattr(demo, "credentials_configured", lambda request=None: True)
    monkeypatch.setattr(v21_demo, "state_for", lambda request: v21_states[USER])
    monkeypatch.setattr(demo_manual, "manual_status", lambda request, account: {"plans": []})
    result = asyncio.run(twin.build_status(object()))
    for scanner in (result["scanner"], result["original_v2_live"]["scanner"]):
        assert scanner["last_scan_at"] and scanner["stage"] == "SCAN_COMPLETE"
        assert scanner["last_24h"]["scans"] == 1 and scanner["scanned_symbol_count"] == 1
        assert scanner["last_failure"] is None
    assert bg.GRANT not in result["auto"] and v21_states[USER]["auto"][bg.GRANT]


def test_silent_failures_reach_the_screen(monkeypatch, market):
    from app import cockpit_demo_twin as twin

    async def slow(*args, **kwargs):
        raise TimeoutError

    monkeypatch.setattr(execution, "live_candidates", slow)
    demo_states, v21_states = states()
    run_loop(monkeypatch, application(Pool({}), demo_states, v21_states))
    assert twin._bot_scanner(v21_states[USER], True)["last_failure"]["message"]
    demo_states, v21_states = states(_arm_revoked=True)
    run_loop(monkeypatch, application(Pool({}), demo_states, v21_states))
    assert "kilidi kapalı" in twin._bot_scanner(v21_states[USER], True)["last_failure"]["message"]


def test_ban_record_stored_as_json_text_is_read(tmp_path):
    import json

    from app.binance_rate_limit import BinanceGlobalBan

    ban = BinanceGlobalBan(tmp_path / "ban.json")
    until = time.time() + 60
    assert ban._validated_state(json.dumps({"blocked_until_epoch": until, "status_code": 429}))["blocked_until_epoch"] == until
