"""Kais premium sesi: cevap metnini Azure Speech ile MP3'e çevirir.

AZURE_SPEECH_KEY ve AZURE_SPEECH_REGION yoksa kapalıdır; istemci cihaz sesine döner.
Metin ve ses saklanmaz, günlüklere yazılmaz.
"""
from __future__ import annotations

import logging
import os
import re
import time
from xml.sax.saxutils import escape

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, ValidationError

from .v22_commercial import authenticated_user

router = APIRouter(prefix="/api/assistant", tags=["Customer assistant"])
logger = logging.getLogger(__name__)

VOICES = {"tr": ("tr-TR", "tr-TR-AhmetNeural"), "en": ("en-US", "en-US-AndrewNeural")}
MAX_CHARS = 900
# Bir üye ücretsiz kotayı tek başına bitiremesin (süreç belleğinde; yeniden başlatınca sıfırlanır).
USER_DAILY_CHARS = 15_000
_used: dict[str, tuple[int, int]] = {}
_transport: httpx.AsyncBaseTransport | None = None  # yalnız testler


class SpeechInput(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_CHARS)
    language: str = "tr"
    rate: int = Field(default=0, ge=-35, le=35)


def unavailable(status: int) -> JSONResponse:
    return JSONResponse({"detail": "Premium ses kullanılamıyor."}, status_code=status)


@router.post("/speech")
async def assistant_speech(request: Request) -> Response:
    user_id = str(authenticated_user(request)["id"])
    key = os.getenv("AZURE_SPEECH_KEY", "").strip()
    region = os.getenv("AZURE_SPEECH_REGION", "").strip().lower()
    if not key or not re.fullmatch(r"[a-z0-9]+", region):
        return unavailable(503)
    try:
        payload = SpeechInput.model_validate(await request.json())
    except (ValueError, ValidationError):
        return unavailable(422)
    day = int(time.time() // 86400)
    used_day, used = _used.get(user_id, (day, 0))
    used = used if used_day == day else 0
    if used + len(payload.text) > USER_DAILY_CHARS:
        return unavailable(429)
    _used[user_id] = (day, used + len(payload.text))
    locale, voice = VOICES.get(payload.language, VOICES["tr"])
    # XML'de geçersiz denetim karakterleri Azure'da isteği bozar.
    clean = escape(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", " ", payload.text))
    ssml = (f"<speak version='1.0' xml:lang='{locale}'><voice name='{voice}'>"
            f"<prosody rate='{payload.rate:+d}%'>{clean}</prosody></voice></speak>")
    try:
        async with httpx.AsyncClient(timeout=8, transport=_transport) as client:
            result = await client.post(
                f"https://{region}.tts.speech.microsoft.com/cognitiveservices/v1",
                content=ssml.encode("utf-8"),
                headers={"Ocp-Apim-Subscription-Key": key, "Content-Type": "application/ssml+xml",
                         "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3", "User-Agent": "KaisTrade"},
            )
    except httpx.HTTPError:
        logger.warning("Premium speech request failed")
        return unavailable(502)
    if result.status_code != 200 or not result.content:
        logger.warning("Premium speech provider status=%s", result.status_code)
        return unavailable(502)
    return Response(result.content, media_type="audio/mpeg", headers={"Cache-Control": "no-store"})
