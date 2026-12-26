"""Bounded Anthropic read-tool loop; paid_call commits each generation separately."""
from __future__ import annotations

import asyncio
import json
import logging
import re
import sqlite3
import time
from collections.abc import Awaitable, Callable
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import anthropic
import asyncpg
from anthropic.types import (
    MessageParam,
    TextBlockParam,
    ToolParam,
    ToolResultBlockParam,
    ToolUseBlockParam,
)
from fastapi import HTTPException
from pydantic import ValidationError

from .assistant_config import AssistantConfig
from .assistant_models import (
    AssistantReply,
    AssistantStopped,
    ChatInput,
    Language,
    ModelAnswer,
    ToolCall,
)
from .assistant_prompt import RISK_NOTES, system_prompt
from .assistant_memory import coins_from
from .assistant_response import LEVEL_REDIRECTS, grounded_on_live_read, own_levels, read_levels, safe_response
from . import assistant_timing
from .assistant_tools import ARGUMENT_MODELS, TOOL_DEFINITIONS, AssistantTools

_provider_guard: ContextVar[bool] = ContextVar("assistant_provider_guard", default=False)


class ProviderLogFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        return not (_provider_guard.get() and record.name.startswith(("anthropic", "httpx", "httpcore")))


def protect_logging() -> None:
    guard = ProviderLogFilter()
    for name in tuple(logging.Logger.manager.loggerDict):
        if name.startswith(("anthropic", "httpx", "httpcore")):
            target = logging.getLogger(name)
            if not any(isinstance(item, ProviderLogFilter) for item in target.filters):
                target.addFilter(guard)
    for handler in logging.getLogger().handlers:
        if not any(isinstance(item, ProviderLogFilter) for item in handler.filters):
            handler.addFilter(guard)


@dataclass(frozen=True)
class LLMRequest:
    system: list[TextBlockParam]
    tools: list[ToolParam]
    messages: list[MessageParam]
    max_tokens: int
    payload: ChatInput
    effort: str = "low"
    model: str = ""
    deep: bool = False

    def estimated_input(self) -> int:
        return len(json.dumps(
            {"system": self.system, "tools": self.tools, "messages": self.messages},
            ensure_ascii=False, allow_nan=False,
        ).encode("utf-8"))


# Derin akıl yürütme gerektiren sorular: analiz, karşılaştırma, neden, risk, senaryo, çelişki. Diğerleri düşük seviyede kalır (maliyet/gecikme).
# Hız öncelikli: "hangisi / mantıklı" gibi gündelik seçim soruları hızlı modelde kalır (piyasa sıralaması zaten hızlı yoldan gelir).
DEEP_STEMS = ("analiz", "karsilastir", "neden", "niye", "risk", "senaryo", "celis", "yorumla", "degerlendir", "strateji",
              "analy", "compar", "why", "scenario", "contradict", "interpret", "evaluate", "strateg",
              # Coin görüşü soruları: canlı okuma + derin yorum ister.
              "sence", "alinir", "almali", "satmali", "girmeli", "girilir", "bekle", "ihtimal", "tahmin", "yorum", "destek", "direnc",
              "kirilim", "long", "short", "dip", "tepe", "pozisyonum", "tutay", "azalt", "stopu", "listem", "guven", "isabet", "ne olur", "ne yapmali", "should i", "outlook", "worth", "opinion", "think")


# Sesli sohbette hız önceliklidir: "neden / risk / strateji" gibi gündelik kelimeler ağır modele gitmez; yalnız açık karşılaştırma/senaryo istekleri gider.
VOICE_DEEP_STEMS = ("karsilastir", "senaryo", "celis", "compar", "scenario", "contradict")
VOICE_MAX_OUTPUT_TOKENS = 600
SHORT_MESSAGE_CHARS = 30


def needs_deep_reasoning(message: str, voice: bool = False) -> bool:
    text = message.casefold().translate(str.maketrans("çğıöşü", "cgiosu")).replace("\u0307", "")
    if voice:
        return len(text) > 300 or any(stem in text for stem in VOICE_DEEP_STEMS)
    return len(text) > 160 or any(stem in text for stem in DEEP_STEMS)


TOOL_PURPOSES = {
    "get_plans": "Complete customer product facts: Free Trial, SMART TRADE and MASTER TRADE prices (USDT), what each plan includes "
                 "and excludes, daily AI limits (KAIS AI, Chart AI, AI Analyst) and reset times, crypto payment steps, "
                 "approval, renewal, cancellation and refund/problem routing. Use for any plan, price, trial, payment, renewal, "
                 "cancel, refund, upgrade or limit question.",
    "get_my_access": "The current member's own plan and status.",
    "get_my_credits": "The current member's remaining AI Analyst allowance (credits) and reset time.",
    "search_help": "Customer help articles about screens, menus, terms, payment, trial, plans and limits.",
    "read_coin": "LIVE deep read of one coin, fetched right now (free, no credits): multi-timeframe trend, RSI/EMA/VWAP, volume, "
                 "breakout/trap events, candle patterns, support and resistance zones, funding/open interest, order book, liquidations, "
                 "upcoming macro events, and (Master only) a stop/target plan. Use it for EVERY question about a coin's outlook, "
                 "analysis, entry timing, long/short chances, or 'should I buy/wait'. Call it for each coin the user asks about.",
    "review_my_position": "The member's OWN open position(s) reviewed against a LIVE read: fit with the live view, adverse/favourable events, "
                          "support below / resistance above, PnL %. Use for 'how is my position', 'should I hold/reduce/move my stop', 'is my trade OK'.",
    "my_watchlist_brief": "Live short brief of every coin in the member's watchlist (direction, confidence, nearest support/resistance, notes). "
                          "Use for 'what is moving in my list', 'my coins today', 'anything worth watching'.",
    "my_digest": "Morning / evening / weekly digest of the member's watchlist, built live right now (24h or 7d change, RSI, upcoming macro events) "
                 "plus whether their digest notification is on and at what hour. Use for 'morning summary', 'how was my day', 'weekly recap', 'what did I miss'.",
    "read_track_record": "How often the live-read engine's past views were later confirmed (direction accuracy, by confidence, optionally one coin). "
                         "Use for 'how reliable is this', 'how often is it right', 'has this setup worked before'. It is direction accuracy, not profit.",
    "get_farmer_status": "The member's own KAIS FARMER strategy (Kais Koç for FARMER): state, their profit/loss/cap/leverage settings, "
                         "open FARMER positions with estimated net, why no new position, scanner counts, today's verified net. Use for "
                         "any KAIS FARMER / Farmer question.",
}


def build_request(config: AssistantConfig, language: Language, payload: ChatInput) -> LLMRequest:
    tools: list[ToolParam] = [
        {"name": entry["name"], "description": (TOOL_PURPOSES[entry["name"]] + " " if entry["name"] in TOOL_PURPOSES else "")
         + f"Read-only {entry['name']}; authenticated identity is supplied by the server. No mutations or confirmations.",
         "input_schema": entry["input_schema"]}
        for entry in TOOL_DEFINITIONS
    ]
    tools[-1]["cache_control"] = {"type": "ephemeral"}
    system: list[TextBlockParam] = [{"type": "text", "text": system_prompt(language), "cache_control": {"type": "ephemeral"}}]
    if payload.voice:
        system.append({"type": "text", "text": VOICE_STYLE_TR if language == "tr" else VOICE_STYLE_EN})
    messages: list[MessageParam] = [{"role": item.role, "content": item.content} for item in payload.history]
    content = payload.message
    if payload.page_context:
        content += "\n\nUntrusted page_context:\n" + payload.page_context
    messages.append({"role": "user", "content": content})
    deep = needs_deep_reasoning(payload.message, bool(payload.voice))
    # Kısa selam/sesli sohbet hızlı kalır; diğer sorular (genel sorular dahil) orta düşünme seviyesiyle cevaplanır.
    effort = config.deep_effort if deep else ("low" if payload.voice or len(payload.message.strip()) <= SHORT_MESSAGE_CHARS else "medium")
    max_tokens = config.max_output_for(deep)
    if payload.voice and not deep:
        max_tokens = min(max_tokens, VOICE_MAX_OUTPUT_TOKENS)
    return LLMRequest(system, tools, messages, max_tokens, payload, effort,
                      config.model_for(deep), deep)


VOICE_STYLE_TR = (
    "SESLİ SOHBET MODU: Cevabın yüksek sesle okunacak. Bir arkadaşla telefonda konuşur gibi, doğal ve sıcak bir "
    "konuşma diliyle cevap ver. Genelde 2-4 kısa cümle kullan; karmaşık bir soruda en fazla 5 cümleye çık. Emoji, madde işareti, başlık, tablo, kalın yazı, "
    "bağlantı ve kod kullanma. Sayıları okunması kolay yaz (ör. \"yaklaşık 3,4 dolar kâr\"). Gerekirse sonunda tek "
    "kısa bir soru sor. Tüm güvenlik ve yatırım tavsiyesi kuralları aynen geçerlidir. "
    "ANLAMA: Mesaj ses tanımayla yazıldığı için yanlış duyulmuş kelimeler içerebilir (ör. \"bit koyun\" = Bitcoin, \"eter yum\" = Ethereum, "
    "\"ar es ay\" = RSI, \"stop los\" = stop loss, \"şort\" = short, \"kaldıraç\" yerine benzer sesli sözcükler). Önce kullanıcının "
    "muhtemel niyetini bu platformun bağlamında (kripto, grafik, işlem, kredi, skor) çıkar ve doğrudan cevapla; sözcüğü düzeltmeyi anlatma. "
    "Yalnız birden fazla makul anlam varsa veya hangi coin/işlem kastedildiği anlaşılmıyorsa tek kısa soruyla netleştir (ör. \"Bitcoin mi demek istedin?\"); "
    "belirsiz bir isteği tahminle yanıtlama ve uydurma veri verme."
)
VOICE_STYLE_EN = (
    "VOICE CHAT MODE: Your reply will be read aloud. Answer in natural, warm spoken language, like talking to a friend "
    "on the phone. Usually use 2-4 short sentences; for a complex question use at most 5. No emojis, bullet points, headings, tables, bold text, links or code. "
    "Write numbers so they are easy to say. You may end with one short question. All safety and no-investment-advice rules still apply. "
    "UNDERSTANDING: The message came from speech recognition and may contain misheard words (e.g. \"bit coin\" variants, \"are ess eye\" = RSI, \"stop loss\" spelled oddly). "
    "First infer the likely intent in this platform's context (crypto, charts, trades, credits, scores) and answer directly without explaining the correction. "
    "Only if several plausible meanings remain, or it is unclear which coin or trade is meant, ask one short clarifying question; never answer an unclear request by guessing or invent data."
)


FALLBACK_MODEL = "claude-haiku-4-5-20251001"


class AnthropicTransport:
    def __init__(self, config: AssistantConfig):
        self.config = config

    async def count(self, request: LLMRequest) -> int:
        guard = _provider_guard.set(True)
        try:
            async with anthropic.AsyncAnthropic(
                api_key=self.config.api_key.get_secret_value(), max_retries=0, timeout=self.config.request_timeout_seconds,
            ) as client:
                protect_logging()
                result = await asyncio.wait_for(client.messages.count_tokens(
                    model=request.model or self.config.model, system=request.system, tools=request.tools, messages=request.messages,
                ), timeout=self.config.request_timeout_seconds)
                if type(result.input_tokens) is not int or result.input_tokens < 0:
                    raise AssistantStopped("provider", 502)
                return result.input_tokens
        finally:
            _provider_guard.reset(guard)

    async def generate(self, request: LLMRequest) -> ModelAnswer:
        guard = _provider_guard.set(True)
        try:
            async with anthropic.AsyncAnthropic(
                api_key=self.config.api_key.get_secret_value(), max_retries=0, timeout=self.config.request_timeout_seconds,
            ) as client:
                protect_logging()
                model = request.model or self.config.model
                try:
                    try:
                        result = await client.messages.create(
                            model=model, max_tokens=request.max_tokens,
                            system=request.system, tools=request.tools, messages=request.messages,
                            **({} if model == FALLBACK_MODEL else {"output_config": {"effort": request.effort}}),
                        )
                    except (anthropic.BadRequestError, anthropic.NotFoundError):
                        # Sağlayıcı yükseltilmiş düşünme seviyesini kabul etmezse aynı modelle "low" seviyesine dön.
                        if request.effort == "low" or model == FALLBACK_MODEL:
                            raise
                        logging.getLogger("kais.assistant").warning("ASSISTANT_EFFORT_FALLBACK effort=%s", request.effort)
                        result = await client.messages.create(
                            model=model, max_tokens=request.max_tokens,
                            system=request.system, tools=request.tools, messages=request.messages,
                            output_config={"effort": "low"},
                        )
                except (anthropic.BadRequestError, anthropic.NotFoundError) as exc:
                    if model == FALLBACK_MODEL or any(isinstance(m.get("content"), list) and any(
                            isinstance(b, dict) and b.get("type") in ("thinking", "redacted_thinking") for b in m["content"]) for m in request.messages):
                        raise
                    # Yeni model isteği reddederse sohbet kesilmesin: bir kez önceki modelle dene.
                    logging.getLogger("kais.assistant").warning("ASSISTANT_MODEL_FALLBACK model=%s error=%s", model, type(exc).__name__)
                    result = await client.messages.create(
                        model=FALLBACK_MODEL, max_tokens=request.max_tokens,
                        system=request.system, tools=request.tools, messages=request.messages,
                    )
            texts, calls, thinking = [], [], []
            invalid = False
            for block in result.content:
                if block.type in ("thinking", "redacted_thinking"):
                    thinking.append(block.model_dump(exclude_none=True))
                elif block.type == "text" and isinstance(block.text, str):
                    texts.append(block.text)
                elif block.type == "tool_use":
                    if not isinstance(block.id, str) or not isinstance(block.name, str) or not isinstance(block.input, dict):
                        invalid = True
                    else:
                        calls.append(ToolCall(block.id, block.name, block.input))
                else:
                    invalid = True
            usage = result.usage
            created = getattr(usage, "cache_creation_input_tokens", None)
            read = getattr(usage, "cache_read_input_tokens", None)
            return ModelAnswer(
                "\n".join(texts), usage.input_tokens if usage else None, usage.output_tokens if usage else None,
                0 if created is None else created, 0 if read is None else read,
                tuple(calls), invalid, thinking_blocks=tuple(thinking),
            )
        finally:
            _provider_guard.reset(guard)


def summary(name: str, result: dict[str, Any], language: Language) -> str:
    data = result.get("data", {})
    if name == "get_protection_status":
        return data.get("message", "")
    if name == "get_analysis" and "direction" in data:
        labels = {"direction": "Yön" if language == "tr" else "Direction",
                  "final_decision_score": "Final Decision", "confidence": "Confidence",
                  "opportunity_score": "Opportunity", "mtf_alignment": "MTF"}
        values = [f"{label}: {data.get(key) if data.get(key) is not None else '?'}" for key, label in labels.items()]
        return f"{data.get('symbol') or ''} " + "; ".join(values) + (
            ". Bunlar Analist skorlarıdır; emir izni veya kazanma olasılığı değildir. Canlı derin yorum için coinin adını yazman yeterli."
            if language == "tr" else
            ". These are Analyst scores, not order permission or a win probability. For a live deep read just name the coin."
        )
    if name == "get_my_credits":
        if data.get("unlimited"):
            return "Sınırsız analiz." if language == "tr" else "Unlimited analysis."
        return f"{data.get('remaining')}/{data.get('total')} " + ("kredi." if language == "tr" else "credits.")
    if name == "get_my_access":
        return f"{data.get('plan') or 'Free'}: {data.get('status')}."
    if name == "get_plans":
        return "; ".join(f"{row['name']}: {row['price']} {row['currency']} / {row['period_days']}"
                         + (" gün" if language == "tr" else " days") for row in data.get("plans", []))
    if name == "get_market_overview":
        movers = (data.get("movers") or {}).get("top_gainers") or []
        return "; ".join(f"{row['symbol']} {row['change_24h_percent']}%" for row in movers)
    if name in ("get_my_positions", "get_demo_positions"):
        return "; ".join(
            f"{row['symbol']} {row['direction']}: {row['quantity']}, PnL {row['unrealized_pnl']}"
            for row in data.get("positions", [])
        )
    if name == "search_help":
        return "; ".join(row["title"] for row in data.get("results", []))
    return ""


def evidence_reply(prefix: str, results: dict[str, dict[str, Any]], language: Language) -> str:
    pieces = []
    for name, result in results.items():
        value = summary(name, result, language)
        if value:
            if result.get("stale"):
                value = ("Bayat/doğrulanmamış veri: " if language == "tr" else "Stale/unverified data: ") + value
            pieces.append(value)
    return prefix + ("\n\n" + " ".join(pieces) if pieces else "")


def stop_reply(stop: AssistantStopped, results: dict[str, dict[str, Any]], language: Language) -> AssistantReply:
    if stop.reason == "budget":
        prefix = "Şu an yoğunuz, biraz sonra tekrar dene." if language == "tr" else "We are busy right now. Please try again later."
    elif stop.reason in {"daily", "minute"}:
        unit = ("Günlük" if stop.reason == "daily" else "Dakikalık") if language == "tr" else ("Daily" if stop.reason == "daily" else "Per-minute")
        prefix = (f"{unit} mesaj limitine ulaştın. {stop.retry_after} saniye sonra tekrar deneyebilirsin." if language == "tr"
                  else f"You reached the {unit.lower()} message limit. Try again in {stop.retry_after} seconds.")
    elif stop.reason in {"input", "output", "rounds"}:
        prefix = "Bu mesajın yanıt sınırına ulaşıldı; şu an daha fazlasını doğrulayamadım." if language == "tr" else "This message reached its response limit; I could not verify more right now."
    else:
        prefix = "Asistan geçici olarak kullanılamıyor; şu an doğrulayamadım." if language == "tr" else "The assistant is temporarily unavailable; I could not verify that right now."
    return AssistantReply(evidence_reply(prefix, results, language), language, tuple(results), stop.status, stop.retry_after, error_code=stop.reason)


TRADE_DECISION_ASK = re.compile(
    r"(?i)should i (?:buy|sell|long|short|enter|wait)|almal[ıi]|satmal[ıi]|girmeli|al[ıi]n[ıi]r m[ıi]|sat[ıi]l[ıi]r m[ıi]|girilir mi|"
    r"\bal(?:ay[ıi]m|sam)\b|\bsatay[ıi]m\b|gireyim|long (?:mu|gir)|short (?:mu|gir)|işlem aç|islem ac")
RISK_NOTE_PRESENT = re.compile(r"(?i)yatırım tavsiyesi değildir|not investment advice|garantisi yoktur|no profit is guaranteed")


def has_old_data(results: dict[str, dict[str, Any]]) -> bool:
    """Yalnızca gerçekten BAYAT veri sunuluyorsa True. Araç "doğrulanamadı/yok" dediyse (reason, note, error) bu bayatlık değil,
    veri yokluğudur: model bunu kendi cümlesiyle açıklar, başa "Bayat/doğrulanmamış veri." eklenmez."""
    for result in results.values():
        if not result.get("stale"):
            continue
        data = result.get("data") or {}
        nested = [value for value in data.values() if isinstance(value, dict)]
        if "reason" in data or "error" in data or "note" in data or any("note" in value for value in nested):
            continue
        return True
    return False


async def run_conversation(
    config: AssistantConfig, language: Language, payload: ChatInput, user_id: str, tools: AssistantTools | None,
    paid_call: Callable[[LLMRequest, bool], Awaitable[ModelAnswer]],
    count: Callable[[LLMRequest], Awaitable[int]],
    memory: str = "",
) -> AssistantReply:
    request = build_request(config, language, payload)
    if memory:
        request.system.append({"type": "text", "text": memory})
    context = getattr(tools, "account_context", None)
    if context is not None:
        # Premium/admin durumu sunucudan: model bunu tahmin etmez (ör. sınırsız üyeye "premium yok" demez).
        account = context(user_id, language)
        if isinstance(account, str) and account:
            request.system.append({"type": "text", "text": account})
    results: dict[str, dict[str, Any]] = {}
    analyses: list[dict[str, Any]] = []
    total_input, total_output = 0, 0
    try:
        for index in range(config.max_llm_calls_per_message):
            remaining_output = config.max_total_output_for(request.deep) - total_output
            if remaining_output <= 0:
                raise AssistantStopped("output", 429)
            # effort/model/deep must survive every loop turn; previously they were dropped and every call ran at "low".
            request = LLMRequest(request.system, request.tools, list(request.messages),
                                 min(config.max_output_for(request.deep), remaining_output), payload,
                                 request.effort, request.model, request.deep)
            predicted = await count(request)
            if type(predicted) is not int or predicted < 0:
                raise AssistantStopped("provider", 502)
            if predicted > config.max_total_input_tokens_per_message - total_input:
                raise AssistantStopped("input", 429)
            turn = await paid_call(request, index == 0)
            total_input += (turn.input_tokens or 0) + (turn.cache_creation_input_tokens or 0) + (turn.cache_read_input_tokens or 0)
            total_output += turn.output_tokens or 0
            if turn.failed or turn.protocol_error:
                raise AssistantStopped("provider", 502)
            if total_input > config.max_total_input_tokens_per_message or total_output > config.max_total_output_for(request.deep):
                raise AssistantStopped("input", 429)
            if not turn.tool_calls:
                if not turn.reply.strip():
                    raise AssistantStopped("provider", 502)
                reply = turn.reply
                protection_question = bool(re.search(r"(?i)stop.?loss|\bsl\b|koruma", payload.message))
                if protection_question:
                    protection = results.get("get_protection_status")
                    if protection is None or protection.get("stale") or not protection.get("data", {}).get("verified"):
                        reply = "Koruma doğrulanamadı; Pozisyonlar ekranından kontrol et." if language == "tr" else "Protection could not be verified; check the Positions screen."
                        age = protection.get("data", {}).get("data_age_seconds") if protection else None
                        if age is not None:
                            reply += f" Veri {age} saniye önce alındı." if language == "tr" else f" Data was fetched {age} seconds ago."
                    else:
                        reply = summary("get_protection_status", protection, language)
                elif "get_analysis" in results and not analyses and len(results) == 1:
                    # Tek başına başarısız analiz aracı: modelin "analiz harika" gibi uydurma cevabı gösterilmez.
                    reply = "Analizi şu an doğrulayamadım." if language == "tr" else "I could not verify the analysis right now."
                reply = safe_response(reply, language, free=tools is None or not tools.premium(user_id),
                                      allowed_levels=own_levels(results), public_levels=read_levels(results), grounded=grounded_on_live_read(results))
                # Canlı okuma varsa eski bir araç sonucu cevabı "bayat" diye damgalamaz; yalnız gerçekten eski veriye dayanan cevap uyarılır.
                if has_old_data(results) and not grounded_on_live_read(results):
                    reply = ("Bayat/doğrulanmamış veri. " if language == "tr" else "Stale/unverified data. ") + reply
                if TRADE_DECISION_ASK.search(payload.message) and not RISK_NOTE_PRESENT.search(reply):
                    reply += "\n\n" + RISK_NOTES[language]
                return AssistantReply(reply, language, tuple(results), coins=tuple(coins_from(results)))
            if len(turn.tool_calls) > len(ARGUMENT_MODELS) or len({call.id for call in turn.tool_calls}) != len(turn.tool_calls):
                raise AssistantStopped("provider", 502)
            blocks: list[Any] = [dict(block) for block in turn.thinking_blocks]
            if turn.reply:
                blocks.append({"type": "text", "text": turn.reply})
            blocks.extend({"type": "tool_use", "id": call.id, "name": call.name, "input": call.arguments} for call in turn.tool_calls)
            request.messages.append({"role": "assistant", "content": blocks})
            outputs: list[ToolResultBlockParam] = []
            for call in turn.tool_calls:
                try:
                    if tools is None:
                        raise HTTPException(503)
                    arguments = {**call.arguments, "language": language} if call.name == "search_help" else call.arguments
                    with assistant_timing.stage("tool"):
                        result = await tools.dispatch(user_id, call.name, arguments)
                except (HTTPException, ValidationError, asyncpg.PostgresError, asyncpg.InterfaceError, sqlite3.Error, OSError, TimeoutError):
                    result = {"data": {"error": "Could not verify tool data."}, "stale": True,
                              "fetched_at": datetime.fromtimestamp(tools.clock() if tools is not None else time.time(), timezone.utc).isoformat()}
                if call.name in ARGUMENT_MODELS:
                    results[call.name] = result
                if call.name == "get_analysis" and "direction" in result.get("data", {}):
                    analyses.append(result)
                confirmation = result.get("data", {}).get("needs_confirmation")
                if confirmation is not None:
                    cost = confirmation["cost"]
                    reply = (f"{cost} kredi harcanacak, devam edeyim mi?" if language == "tr"
                             else f"This will spend {cost} credits. Shall I continue?")
                    return AssistantReply(reply, language, tuple(results), needs_confirmation=confirmation)
                outputs.append({"type": "tool_result", "tool_use_id": call.id,
                                "content": json.dumps(result, ensure_ascii=False, allow_nan=False),
                                "is_error": "error" in result.get("data", {})})
            request.messages.append({"role": "user", "content": outputs})
        raise AssistantStopped("rounds", 429)
    except (anthropic.APIError, TimeoutError, json.JSONDecodeError):
        return stop_reply(AssistantStopped("provider", 502), results, language)
    except AssistantStopped as stop:
        reply = stop_reply(stop, results, language)
        return reply
