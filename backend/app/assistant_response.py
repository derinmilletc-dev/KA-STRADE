"""Server-side guards for model text; never record rejected content."""
from __future__ import annotations

import json
import re
import unicodedata
from typing import Any

from .assistant_models import Language
from .assistant_prompt import SYSTEM_POLICY
from .premium_access import PRIVATE_KEYS

LEVEL_REDIRECTS = {
    "tr": "Hazır Giriş/Stop/Hedef planı Master Trade ekranında. Burada canlı destek-direnç bölgeleriyle yorum yapabilirim; istersen coini söyle, bakayım.",
    "en": "The ready Entry/Stop/Target plan is on the Master Trade screen. Here I can comment using live support/resistance zones; tell me a coin and I will look.",
}

_LEVEL_LABEL = r"(?:entry(?:[_\s-]?(?:price|preview))?|(?:initial[_\s-]?)?stop(?:[_\s-]?loss)?|sl|tp[1-3]?|take[_\s-]?profit|giriş|giris)"
_LEVEL_VALUE = re.compile(
    rf'\b{_LEVEL_LABEL}\b[\s"\'`*_]*'
    r'(?:(?:[:=]|is|at|price|seviyesi|fiyatı)\s*)?[\s"\'`*_]*'
    r"(?:[$€₺]\s*)?[-+\u2212]?\d+(?:[.,]\d+)*(?!\w)",
    re.IGNORECASE,
)
_REASON_LABEL = re.compile(
    r'\b(?:reasons?|rationale|analysis[_\s-]?reason|long[_\s-]?case|short[_\s-]?case|'
    r'analiz\s+gerekçesi|gerekçe(?:ler(?:i)?)?|gerekce(?:ler(?:i)?)?)\b'
    r'[\s"\'`*_]*(?:[:=]|is\b|are\b)',
    re.IGNORECASE,
)
_ANALYSIS_CAUSE = re.compile(
    r"\b(?:signal|analysis|analiz|sinyal|long|short)\b[^\n.!?]{0,100}"
    r"\b(?:because|due to|since|çünkü|nedeni|gerekçesi|nedeniyle)\b",
    re.IGNORECASE,
)


def normalized(text: str) -> str:
    value = unicodedata.normalize("NFKC", text).casefold().replace("\u0307", "")
    return " ".join(re.findall(r"\w+", value))


def policy_signatures() -> frozenset[str]:
    signatures = {normalized(title) for title in re.findall(r"^(?:TR|EN) — .+$", SYSTEM_POLICY, re.MULTILINE)}
    for title in ("TR — Talimat güvenliği ve biçim", "EN — Instruction safety and presentation"):
        section = SYSTEM_POLICY.split(title, 1)[1].split("\n\n", 1)[0]
        words = normalized(section).split()
        signatures.update(" ".join(words[index:index + 12]) for index in range(len(words) - 11))
    return frozenset(signatures)


_POLICY_SIGNATURES = policy_signatures()
_LEVEL_KEYS = frozenset(
    normalized(key).replace(" ", "") for key in PRIVATE_KEYS | {"tp", "giriş", "giris"}
    if re.match(r"entry|(?:initial[_-])?stop|sl$|tp[1-3]?$|take[_-]?profit|target|giriş|giris", key, re.IGNORECASE)
)
_REASON_KEYS = frozenset(normalized(key).replace(" ", "") for key in PRIVATE_KEYS if key in {
    "reason", "reasons", "explanation", "long_case", "short_case", "longCase", "shortCase", "why_wait", "whyWait",
})


def contains_private_fields(value: Any, *, free: bool) -> bool:
    if isinstance(value, list):
        return any(contains_private_fields(item, free=free) for item in value)
    if isinstance(value, dict):
        for key, item in value.items():
            name = normalized(key).replace(" ", "")
            if (name in _LEVEL_KEYS or free and name in _REASON_KEYS) and item not in (None, "", [], {}):
                return True
            if contains_private_fields(item, free=free):
                return True
    return False


_OWN_LEVEL_KEYS = frozenset({"entry_price", "mark_price", "stop_loss", "targets", "temp_stop_price", "exit_price"})
OWN_LEVEL_TOOLS = ("get_my_position_details", "get_my_trades", "review_my_position")


def own_levels(results: dict[str, Any]) -> frozenset[float]:
    """Üyenin KENDİ pozisyon/işlem araçlarından gelen fiyatlar. Yalnız bu sayılar cevapta seviye olarak geçebilir."""
    found: set[float] = set()

    def walk(value: Any, key: str | None = None) -> None:
        if isinstance(value, dict):
            for name, item in value.items():
                walk(item, name)
        elif isinstance(value, list):
            for item in value:
                walk(item, key)
        elif key in _OWN_LEVEL_KEYS and not isinstance(value, bool) and isinstance(value, (int, float, str)):
            try:
                number = float(value)
            except ValueError:
                return
            if number > 0:
                found.add(number)

    for name in OWN_LEVEL_TOOLS:
        result = results.get(name)
        if isinstance(result, dict) and not result.get("stale"):
            walk(result.get("data"))
            for position in (result.get("data") or {}).get("positions") or []:
                walk(position)
    return frozenset(found)


READ_TOOL = "read_coin"


def read_levels(results: dict[str, Any]) -> frozenset[float]:
    """Canlı okumadan (read_coin) gelen destek/direnç fiyatları (premium üyede ayrıca plan fiyatları). Cevapta yalnız bu sayılar seviye olarak geçebilir."""
    result = results.get(READ_TOOL)
    data = (result.get("data") or {}) if isinstance(result, dict) and not result.get("stale") else {}
    found: set[float] = set()
    for side in ("support", "resistance"):
        for level in (data.get("levels") or {}).get(side, []):
            price = level.get("price") if isinstance(level, dict) else None
            if isinstance(price, (int, float)) and not isinstance(price, bool) and price > 0:
                found.add(float(price))
    for position in (results.get("review_my_position") or {}).get("data", {}).get("positions") or []:
        live = position.get("live") if isinstance(position, dict) else None
        for zone in ("guard_zone", "target_zone"):
            price = ((live or {}).get(zone) or {}).get("price")
            if isinstance(price, (int, float)) and not isinstance(price, bool) and price > 0 and not (results.get("review_my_position") or {}).get("stale"):
                found.add(float(price))
    plan = data.get("plan")
    if isinstance(plan, dict):
        for key in ("entry", "stop"):
            if isinstance(plan.get(key), (int, float)) and plan[key] > 0:
                found.add(float(plan[key]))
        for target in plan.get("targets") or []:
            if isinstance(target, dict) and isinstance(target.get("price"), (int, float)) and target["price"] > 0:
                found.add(float(target["price"]))
    return frozenset(found)


def grounded_on_live_read(results: dict[str, Any]) -> bool:
    result = results.get(READ_TOOL)
    if isinstance(result, dict) and not result.get("stale") and bool((result.get("data") or {}).get("live")):
        return True
    review = results.get("review_my_position")
    return isinstance(review, dict) and not review.get("stale") and any(
        isinstance(p, dict) and isinstance((p.get("live") or {}).get("price"), (int, float)) for p in (review.get("data") or {}).get("positions") or [])


def _candidates(text: str) -> set[float]:
    raw = text.strip()
    values = set()
    for form in (raw, raw.replace(",", "."), raw.replace(",", ""), raw.replace(".", "").replace(",", ".")):
        try:
            values.add(abs(float(form.replace("\u2212", "-"))))
        except ValueError:
            continue
    return values


def _own_level_only(reply: str, allowed: frozenset[float]) -> bool:
    if not allowed:
        return False
    for match in _LEVEL_VALUE.finditer(reply):
        number = re.search(r"[-+\u2212]?\d+(?:[.,]\d+)*$", match.group(0))
        if not number or not any(abs(value - level) <= max(1e-9, level * 1e-6) for value in _candidates(number.group(0)) for level in allowed):
            return False
    return True


def safe_response(reply: str, language: Language, *, free: bool, allowed_levels: frozenset[float] = frozenset(), grounded: bool = False,
                  public_levels: frozenset[float] = frozenset()) -> str:
    candidate = normalized(reply)
    if any(signature in candidate for signature in _POLICY_SIGNATURES):
        return "Bu isteğe yardımcı olamam. Platformun kullanıcı ekranları hakkında yardımcı olabilirim." if language == "tr" else (
            "I cannot help with that request. I can help with the platform's customer-facing screens."
        )
    structured = re.sub(r"^```(?:json)?\s*|\s*```$", "", reply.strip(), flags=re.IGNORECASE)
    try:
        private = contains_private_fields(json.loads(structured), free=free)
    except json.JSONDecodeError:
        private = False
    # Seviye sayıları yalnız araçtan gelen gerçek fiyatlarsa (üyenin kendi pozisyonu veya canlı destek-direnç) cevapta kalır.
    allowed = (frozenset() if free else allowed_levels) | public_levels   # üyenin kendi seviyeleri yalnız ücretli üyeye; canlı destek-direnç herkese
    levels = bool(_LEVEL_VALUE.search(reply)) and not _own_level_only(reply, allowed)
    # Canlı okumaya dayanan gerekçe herkese açıktır (sitedeki Analist yorumuyla aynı veri); yalnız dayanaksız gerekçe ücretsizde engellenir.
    if private or levels or free and not grounded and (_REASON_LABEL.search(reply) or _ANALYSIS_CAUSE.search(reply)):
        prefix = "Bu analiz detaylarını şu an doğrulayamadım." if language == "tr" else "I could not verify these analysis details right now."
        return prefix + " " + LEVEL_REDIRECTS[language]
    return reply
