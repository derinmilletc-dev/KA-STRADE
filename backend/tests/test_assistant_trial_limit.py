from types import SimpleNamespace
from unittest.mock import patch

from app.assistant_api import limited_config
from app.assistant_config import AssistantConfig

USER = {"id": "user-a"}


def test_trial_member_gets_the_lower_daily_limit():
    config = AssistantConfig(ANTHROPIC_API_KEY="assistant-tests-not-real")
    with patch("app.member_entitlements.subscription_for_request", return_value={"mode": "FREE_TRIAL"}):
        limited = limited_config(SimpleNamespace(), USER, config)
    assert limited.daily_limit == config.trial_daily_limit == 11
    assert config.daily_limit > config.trial_daily_limit  # original configuration is not modified


def test_paid_member_keeps_the_normal_daily_limit():
    config = AssistantConfig(ANTHROPIC_API_KEY="assistant-tests-not-real")
    with patch("app.member_entitlements.subscription_for_request", return_value={"mode": "STRIPE"}):
        assert limited_config(SimpleNamespace(), USER, config).daily_limit == config.daily_limit


def test_smart_trade_member_gets_thirty_and_master_mode_keeps_forty():
    config = AssistantConfig(ANTHROPIC_API_KEY="assistant-tests-not-real")
    with patch("app.member_entitlements.subscription_for_request", return_value={"mode": "STRIPE", "plan": "SMART_TRADE"}):
        assert limited_config(SimpleNamespace(), USER, config).daily_limit == config.smart_trade_daily_limit == 30
    with patch("app.member_entitlements.subscription_for_request", return_value={"mode": "STRIPE", "plan": "MASTER_MODE"}):
        assert limited_config(SimpleNamespace(), USER, config).daily_limit == config.daily_limit == 40


def test_trial_limit_never_raises_a_lower_configured_daily_limit():
    config = AssistantConfig(ANTHROPIC_API_KEY="assistant-tests-not-real", daily_limit=3)
    with patch("app.member_entitlements.subscription_for_request", return_value={"mode": "FREE_TRIAL"}):
        assert limited_config(SimpleNamespace(), USER, config).daily_limit == 3


def test_owner_has_no_daily_minute_or_per_message_cap():
    config = AssistantConfig(ANTHROPIC_API_KEY="assistant-tests-not-real")
    limited = limited_config(SimpleNamespace(), {"id": "owner", "role": "OWNER"}, config)
    assert limited.daily_limit >= 1_000_000 and limited.per_minute_limit >= 1_000
    assert limited.max_llm_calls_per_message > config.max_llm_calls_per_message
    assert limited.max_total_input_tokens_per_message > config.max_total_input_tokens_per_message
    assert limited.max_total_output_tokens_per_message > config.max_total_output_tokens_per_message
    assert config.max_llm_calls_per_message == 3  # sıradan üyelerin ayarı değişmez
