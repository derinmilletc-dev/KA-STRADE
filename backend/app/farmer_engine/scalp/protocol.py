"""Kais Farmer scalping protokolü (c20-scalp-v1): dondurulmuş sabitler ve SHA-256 özeti.

Bu sayılar KURAMSAL, SABİT seçimlerdir; hiçbir geçmiş sonuç görülerek seçilmedi ve seçilemez (bkz. studies/c20-scalp-onkayit.md).
Değer değiştirmek = yeni sürüm adı (`version`) + yeni ön kayıt. `tests/test_farmer_scalp_protocol.py` özeti kilitli değere karşı denetler.
C19 E1 tanımı 15m için yazıldı; buradaki 5m uyarlaması KANITLANMIŞ DEĞİLDİR, bağımsız sınanacaktır.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class ScalpProtocol:
    version: str = "c20-scalp-v1"
    # --- zaman dilimleri
    signal_interval: str = "5m"
    context_interval: str = "15m"
    timing_interval: str = "1m"
    bar_ms: int = 300_000
    context_bar_ms: int = 900_000
    # --- sinyal (5m, kapanmış mum)
    atr_period: int = 14
    atr_warmup_bars: int = 100
    window_bars: int = 3                    # hareket penceresi = son 3 mum (15 dk)
    move_atr: float = 2.0                   # pencere net hareketi >= 2.0 ATR
    close_location: float = 0.75            # kapanış pencere aralığının yön tarafındaki %25'inde
    volume_multiple: float = 3.0            # pencere quote hacmi >= 3 x önceki toplamların medyanı
    volume_baseline_bars: int = 1440        # 5 gün (kline önbelleği 1500 mumla sınırlı)
    expansion_baseline_bars: int = 288      # 1 gün
    expansion_ratio: float = 1.25           # son 3 mum ort. TR >= 1.25 x önceki 3'lü ort. TR medyanı
    breakout_lookback_bars: int = 20        # kapanış önceki 20 mumun en yükseğini/düşüğünü aşar
    context_ema_period: int = 20            # 15m EMA20 yön bağlamı
    context_min_bars: int = 60
    # --- likidite ve maliyet kapıları
    universe_size: int = 100
    min_quote_volume_24h: float = 10_000_000.0
    min_listing_days: int = 30
    max_spread_bps: float = 4.0
    depth_distance_bps: float = 5.0
    min_depth_over_order: float = 20.0      # orta fiyata 5 bp içindeki derinlik >= 20 x emir tutarı
    max_slippage_bps: float = 6.0           # beklenen tek yön kayma tavanı
    min_atr_over_cost: float = 2.0          # 5m ATR% >= 2 x gidiş-dönüş maliyet
    # --- 1m giriş zamanlaması (canlı veri serbest, ileriye bakış yok)
    timing_window_seconds: int = 90         # 5m kapanışından sonra bu süre içinde
    max_chase_atr: float = 0.5              # sinyal kapanışından yön tarafında en çok 0.5 ATR uzaklaşmış
    max_pullback_atr: float = 0.25          # ters yönde en çok 0.25 ATR geri gelmiş
    timing_close_location: float = 0.5      # son kapanmış 1m mum yön tarafında kapanmış
    # --- tekrar koruması
    signal_cooldown_bars: int = 12          # aynı sembol+yön: 1 saat
    entry_cooldown_seconds: int = 900       # aynı sembolde işlem sonrası 15 dk
    # --- çıkış planı
    structure_lookback_bars: int = 6
    structure_buffer_atr: float = 0.10
    stop_min_atr: float = 0.6
    stop_max_atr: float = 1.5
    tp_atr: float = 1.5
    max_tp_atr: float = 3.0                 # bundan uzak hedef zaman süresinde ulaşılamaz: giriş reddedilir
    min_reward_r: float = 1.2               # brüt hedef >= 1.2 x stop mesafesi + maliyet
    min_net_rr: float = 1.0                 # maliyet sonrası ödül/risk >= 1.0
    be_trigger_fraction: float = 0.6        # hedefin %60'ında başa baş stopu
    be_buffer_cost_multiple: float = 1.0
    trail_enabled: bool = False
    trail_atr: float = 0.8
    max_hold_seconds: int = 1800
    stale_after_seconds: int = 900
    stale_min_progress: float = 0.25        # 15 dk sonra en iyi ilerleme hedefin %25'inden azsa bayat
    # --- maliyet varsayımları (hesaptan gerçek oran okunana kadar; bkz. costs.py)
    taker_bps: float = 5.0
    maker_bps: float = 2.0
    base_slippage_bps: float = 2.0
    impact_bps_at_full_depth: float = 5.0
    stop_slippage_multiple: float = 1.5


PROTOCOL_V1 = ScalpProtocol()


def protocol_hash(protocol: ScalpProtocol = PROTOCOL_V1) -> str:
    return hashlib.sha256(json.dumps(asdict(protocol), sort_keys=True, separators=(",", ":")).encode()).hexdigest()
