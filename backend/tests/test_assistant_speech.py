import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import kais_tts


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(kais_tts, "authenticated_user", lambda request: {"id": "u"})
    monkeypatch.setenv("AZURE_SPEECH_KEY", "test-key")
    monkeypatch.setenv("AZURE_SPEECH_REGION", "westeurope")
    kais_tts._used.clear()
    app = FastAPI()
    app.include_router(kais_tts.router)
    return TestClient(app)


def provider(monkeypatch, status=200):
    seen = []

    def handle(request):
        seen.append(request)
        return httpx.Response(status, content=b"mp3" if status == 200 else b"")

    monkeypatch.setattr(kais_tts, "_transport", httpx.MockTransport(handle))
    return seen


def test_returns_audio_with_turkish_voice_and_escaped_text(client, monkeypatch):
    seen = provider(monkeypatch)
    response = client.post("/api/assistant/speech", json={"text": "BTC <yukarı> & aşağı", "language": "tr"})
    assert response.status_code == 200 and response.content == b"mp3"
    body = seen[0].content.decode()
    assert "tr-TR-AhmetNeural" in body and "&lt;yukarı&gt; &amp;" in body


def test_without_key_it_is_off(client, monkeypatch):
    seen = provider(monkeypatch)
    monkeypatch.delenv("AZURE_SPEECH_KEY")
    assert client.post("/api/assistant/speech", json={"text": "merhaba"}).status_code == 503
    assert not seen


def test_provider_error_and_daily_limit(client, monkeypatch):
    provider(monkeypatch, 429)
    assert client.post("/api/assistant/speech", json={"text": "merhaba"}).status_code == 502
    monkeypatch.setattr(kais_tts, "USER_DAILY_CHARS", 3)
    assert client.post("/api/assistant/speech", json={"text": "merhaba"}).status_code == 429
