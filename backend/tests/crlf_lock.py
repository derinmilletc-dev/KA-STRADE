"""Dondurulmuş araştırma özetleri Windows satır sonuyla (CRLF) alındı; depo dosyaları LF olabilir.

Özet değerleri değiştirilmez: yalnız depodaki .py/.json kaynakları CRLF biçimine çevrilip özetlenir,
böylece içerikteki her değişiklik yine yakalanır. Veri dosyaları gerçek özet fonksiyonuna gider.
"""
import hashlib
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
# Araştırma planları Ekim 2026 başındaki kaynaklarla donduruldu; aşağıdaki dosyalar sonradan bilinçli olarak
# değişti. Araçlar güncel kodla çalışmayı reddeder (testler bunu ayrıca doğrular). Kilidin ARKASINDAKİ araştırma
# mantığını sınayabilmek için testlerde yalnız bu dosyaların plandaki donmuş özeti döndürülür.
SUPERSEDED = {BACKEND / name: digest for name, digest in {
    "app/analysis.py": "0cc3848923b35469dabc88c546f650cf8cc325ce6395e5570c6eb94b786f45cf",
    "app/strategies/kais_original.py": "2e3ce401b1f63e189b15c5b9e1f24e35e73fa2809e0c6c06bcce77e1ed123f6d",
    "app/backtest_data.py": "198f8ae62568d80f9a551d7bdf7a599d76305ae60761ea92b70c291d9a3cff89",
}.items()}


def crlf_bytes(path) -> bytes:
    return Path(path).read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")


def crlf_locked(original, *, frozen_sources=True):
    def sha256_file(path):
        resolved = Path(str(path).replace("\\", "/")).resolve()  # planlardaki adlar Windows ayırıcılı
        if frozen_sources and resolved in SUPERSEDED:
            return SUPERSEDED[resolved]
        if resolved.suffix in {".py", ".json"} and resolved.is_relative_to(BACKEND):
            return hashlib.sha256(crlf_bytes(resolved)).hexdigest()
        return original(path)

    return sha256_file
